import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

/// The Turnwise cloud server. It has a public certificate, so iOS and Android verify it themselves.
const server = String.fromEnvironment('TURNWISE_SERVER', defaultValue: 'https://turnwise.kondurutejas.workers.dev');

typedef Data = Map<String, dynamic>;

class ApiFailure implements Exception {
  final String message;
  final int status;
  ApiFailure(this.message, [this.status = 0]);
  @override
  String toString() => message;
}

class EmployeeApi {
  String token = '';

  Future<Data> send(String action, [Data data = const {}]) async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 12);
    try {
      final request = await client.postUrl(Uri.parse('$server/v1/$action'));
      request.followRedirects = false;
      request.headers.contentType = ContentType.json;
      if (token.isNotEmpty) request.headers.set('Authorization', 'Bearer $token');
      final body = utf8.encode(jsonEncode(data));
      request.contentLength = body.length;
      request.add(body);
      final response = await request.close().timeout(const Duration(seconds: 20));
      final result = jsonDecode(await response.transform(utf8.decoder).join()) as Data;
      if (response.statusCode != 200) {
        throw ApiFailure(result['error'] ?? 'Request failed.', response.statusCode);
      }
      if (action == 'login') token = result.remove('token');
      if (action == 'logout') token = '';
      return result;
    } on ApiFailure {
      rethrow;
    } on HandshakeException {
      throw ApiFailure('Could not make a secure connection. Check the date and Wi-Fi on this phone.');
    } catch (_) {
      throw ApiFailure('No connection. Check your internet and try again.');
    } finally {
      client.close(force: true);
    }
  }

  LiveLink live(void Function(Data) onMessage, void Function(LinkState, String) onState) =>
      LiveLink(token, onMessage, onState)..open();
}

enum LinkState { connecting, live, closed }

/// The audio connection for one work session. It rides out short network drops.
class LiveLink {
  final String token;
  final void Function(Data) onMessage;
  final void Function(LinkState, String) onState;
  LiveLink(this.token, this.onMessage, this.onState);

  static const _giveUp = Duration(seconds: 90);
  WebSocket? _socket;
  Timer? _retry, _ping;
  DateTime _lastPong = DateTime.now(), _lostAt = DateTime.now();
  final _waiting = <Uint8List>[];
  int _tries = 0;
  bool _done = false;

  Future<void> open() async {
    if (_done) return;
    onState(LinkState.connecting, _tries == 0 ? 'Connecting…' : 'Reconnecting…');
    try {
      final socket = await WebSocket.connect(
        '${server.replaceFirst('http', 'ws')}/v1/live',
        headers: {'Authorization': 'Bearer $token'},
      ).timeout(const Duration(seconds: 12));
      if (_done) {
        await socket.close();
        return;
      }
      _socket = socket;
      _tries = 0;
      _lastPong = DateTime.now();
      socket.listen((message) {
        if (message == 'pong') {
          _lastPong = DateTime.now();
        } else if (message is String && !_done) {
          onMessage(jsonDecode(message) as Data);
        }
      }, onDone: () => _lost(socket), onError: (_) => _lost(socket), cancelOnError: true);
      _ping?.cancel();
      _ping = Timer.periodic(const Duration(seconds: 10), (_) {
        if (DateTime.now().difference(_lastPong).inSeconds > 25) {
          socket.close();
          _lost(socket);
        } else {
          socket.add('ping');
        }
      });
      onState(LinkState.live, '');
      _waiting
        ..forEach(socket.add)
        ..clear();
    } catch (_) {
      _again();
    }
  }

  void _lost(WebSocket socket) {
    if (_done || !identical(socket, _socket)) return;
    _socket = null;
    _ping?.cancel();
    // 4001: signed out or access changed. 4002: this account started a session on another phone.
    if (socket.closeCode == 4001 || socket.closeCode == 4002) {
      _done = true;
      onState(
        LinkState.closed,
        socket.closeCode == 4002 ? 'Your session was opened on another phone.' : 'Please sign in again.',
      );
      return;
    }
    _lostAt = DateTime.now();
    _again();
  }

  void _again() {
    if (_done) return;
    if (_tries == 0 && _socket == null && _ping == null) _lostAt = DateTime.now();
    if (DateTime.now().difference(_lostAt) > _giveUp) {
      _done = true;
      onState(LinkState.closed, 'Connection lost. Start a new session when you are back online.');
      return;
    }
    _ping ??= Timer(Duration.zero, () {});
    _tries++;
    onState(LinkState.connecting, 'Reconnecting…');
    _retry?.cancel();
    _retry = Timer(Duration(seconds: _tries < 5 ? _tries : 5), open);
  }

  void send(Uint8List block) {
    final socket = _socket;
    if (socket != null) {
      socket.add(block);
    } else if (!_done) {
      // Keep only the latest few phrases while reconnecting. Live audio should never play late.
      _waiting.add(block);
      if (_waiting.length > 3) _waiting.removeAt(0);
    }
  }

  void close() {
    _done = true;
    _retry?.cancel();
    _ping?.cancel();
    _waiting.clear();
    _socket?.close(1000);
    _socket = null;
  }
}
