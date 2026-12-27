import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'remote.dart';
import 'cloud_pin.dart';

bool isVpnAddress(String value) {
  final address = InternetAddress.tryParse(value);
  return address != null &&
      address.type == InternetAddressType.IPv4 &&
      address.address == value &&
      address.rawAddress[0] == 100 &&
      address.rawAddress[1] >= 64 &&
      address.rawAddress[1] <= 127;
}

HttpClient privateClient(String server) {
  final expectedAddress = cloudHost.isEmpty ? '100.75.95.215' : cloudHost;
  if (server != expectedAddress) {
    throw ApiFailure('This build is paired with Mac $expectedAddress.');
  }
  // Pin the exact leaf certificate without importing it into the iOS trust store.
  final client = HttpClient(context: SecurityContext(withTrustedRoots: false));
  client.badCertificateCallback = (certificate, host, port) {
    final now = DateTime.now();
    return host == expectedAddress &&
        port == 9443 &&
        !now.isBefore(certificate.startValidity) &&
        now.isBefore(certificate.endValidity) &&
        base64Encode(certificate.der) == (cloudHost.isEmpty ? mobileCertificate : cloudCertificate);
  };
  return client;
}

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
  String liveRequest = '';
  String server = '';
  Future<Data> send(
    String action, {
    Data? data,
    Uint8List? audio,
    String? language,
  }) async {
    if (cloudHost.isNotEmpty) {
      if (cloudCertificate.isEmpty) throw ApiFailure('Server pairing incomplete.');
      server = cloudHost;
    }
    final remote = server.isNotEmpty;
    if (remote && cloudHost.isEmpty && !isVpnAddress(server)) {
      throw ApiFailure('Enter the Mac’s NetBird IPv4 address.');
    }
    HttpClient? client;
    try {
      client = (remote ? privateClient(server) : HttpClient())
        ..connectionTimeout = const Duration(seconds: 12)
        ..findProxy = (_) => 'DIRECT';
      final request = await client.postUrl(
        Uri.parse(
          remote
              ? 'https://$server:9443/v1/$action'
              : 'http://127.0.0.1:8767/v1/$action',
        ),
      );
      request.followRedirects = false;
      if (action == 'stream' || action == 'session-audio') {
        if (liveRequest.isNotEmpty)
          request.headers.set('X-Request', liveRequest);
        if (action == 'session-audio')
          request.headers.set(
            'X-Block',
            DateTime.now().microsecondsSinceEpoch.toString(),
          );
      }
      if (token.isNotEmpty) {
        request.headers.set('Authorization', 'Bearer $token');
      }
      if (language != null) request.headers.set('X-Language', language);
      request.headers.contentType = audio == null
          ? ContentType.json
          : ContentType.binary;
      final bytes = audio ?? utf8.encode(jsonEncode(data ?? {}));
      request.contentLength = bytes.length;
      request.add(bytes);
      final response = await request.close().timeout(
        Duration(
          seconds: ['audio', 'review'].contains(action)
              ? 950
              : action == 'session-audio'
              ? 120
              : action == "stream"
              ? 40
              : 15,
        ),
      );
      final result =
          jsonDecode(await response.transform(utf8.decoder).join()) as Data;
      if (response.statusCode != 200) {
        throw ApiFailure(
          result['error'] ?? 'Request failed.',
          response.statusCode,
        );
      }
      if (action == 'login') token = result.remove('token');
      if (action == 'logout') token = '';
      return result;
    } on HandshakeException {
      throw ApiFailure(
        'Could not verify this Turnwise server. Check the app build and certificate.',
      );
    } on ApiFailure {
      rethrow;
    } catch (error) {
      throw ApiFailure(
        'Connection failed (${error.runtimeType}). Check the Turnwise server connection.',
      );
    } finally {
      client?.close(force: true);
    }
  }
}

Uint8List wav(Uint8List pcm) {
  final data = ByteData(44 + pcm.length);
  void tag(int at, String s) {
    data.buffer.asUint8List().setRange(at, at + s.length, s.codeUnits);
  }

  void short(int at, int n) => data.setUint16(at, n, Endian.little);
  void word(int at, int n) => data.setUint32(at, n, Endian.little);
  tag(0, 'RIFF');
  word(4, 36 + pcm.length);
  tag(8, 'WAVEfmt ');
  word(16, 16);
  short(20, 1);
  short(22, 1);
  word(24, 16000);
  word(28, 32000);
  short(32, 2);
  short(34, 16);
  tag(36, 'data');
  word(40, pcm.length);
  data.buffer.asUint8List().setAll(44, pcm);
  return data.buffer.asUint8List();
}
