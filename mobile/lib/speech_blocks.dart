import 'dart:math';
import 'dart:typed_data';

/// Splits 16 kHz, 16-bit mono microphone audio into phrases.
///
/// Silence is never sent. A phrase starts 200 ms before speech, so first syllables survive,
/// and ends at the next natural pause. The longer a phrase runs, the shorter the pause it needs.
/// Cutting at pauses keeps a private sentence out of the work phrase before it.
class SpeechBlocks {
  static const frame = 640; // 20 ms
  static const _lead = 10;
  static const _longest = 150; // 3 seconds
  final _input = BytesBuilder();
  final _before = <Uint8List>[];
  final _phrase = <Uint8List>[];
  final _levels = <double>[];
  double _noise = 60;
  int _quiet = 0, _spoken = 0;

  void clear() {
    _input.clear();
    _before.clear();
    _reset();
  }

  void _reset() {
    _phrase.clear();
    _levels.clear();
    _quiet = _spoken = 0;
  }

  /// Frames of quiet that end a phrase: 400 ms early on, 240 ms after 1 second, 160 ms after 2.5.
  int get _pause => _phrase.length < 50
      ? 20
      : _phrase.length < 125
      ? 12
      : 8;

  List<Uint8List> add(Uint8List chunk) {
    final done = <Uint8List>[];
    _input.add(chunk);
    final data = _input.takeBytes();
    var at = 0;
    for (; at + frame <= data.length; at += frame) {
      final piece = Uint8List.fromList(Uint8List.sublistView(data, at, at + frame));
      final level = _level(piece);
      final speech = level > max(110.0, min(_noise * 2.5, 500));
      // Follow the room noise: down quickly, up slowly, and only between words.
      if (level < _noise) {
        _noise += (level - _noise) * 0.2;
      } else if (!speech) {
        _noise += (level - _noise) * 0.02;
      }
      if (_phrase.isEmpty && !speech) {
        _before.add(piece);
        if (_before.length > _lead) _before.removeAt(0);
        continue;
      }
      if (_phrase.isEmpty) {
        _phrase.addAll(_before);
        _levels.addAll(List.filled(_before.length, 0));
        _before.clear();
      }
      _phrase.add(piece);
      _levels.add(level);
      if (speech) {
        _quiet = 0;
        _spoken++;
      } else {
        _quiet++;
      }
      if (_quiet >= _pause) {
        if (_spoken >= 5) done.add(_join(_phrase));
        _reset();
      } else if (_phrase.length >= _longest) {
        done.add(_split());
      }
    }
    _input.add(Uint8List.sublistView(data, at));
    return done;
  }

  /// Nobody paused for 3 seconds: cut at the quietest moment in the last 1.2 and keep the rest.
  Uint8List _split() {
    var cut = _levels.length - 1;
    for (var i = _levels.length - 60; i < _levels.length - 5; i++) {
      if (_levels[i] < _levels[cut]) cut = i;
    }
    final block = _join(_phrase.sublist(0, cut + 1));
    final rest = _phrase.sublist(cut + 1), levels = _levels.sublist(cut + 1);
    _reset();
    _phrase.addAll(rest);
    _levels.addAll(levels);
    _spoken = rest.length;
    return block;
  }

  static double _level(Uint8List piece) {
    final samples = ByteData.sublistView(piece);
    var energy = 0.0;
    for (var i = 0; i < frame; i += 2) {
      final s = samples.getInt16(i, Endian.little);
      energy += s * s;
    }
    return sqrt(energy / (frame / 2));
  }

  static Uint8List _join(List<Uint8List> pieces) {
    final out = BytesBuilder(copy: false);
    pieces.forEach(out.add);
    return out.takeBytes();
  }
}
