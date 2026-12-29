import CoreML
import Foundation
import WhisperKit

/// Whisper's word list, read from the bundled file so nothing extra is downloaded.
final class WordList: WhisperTokenizer {
  static let end = 50257, firstLanguage = 50259
  let specialTokens = SpecialTokens(
    endToken: end, englishToken: firstLanguage, noSpeechToken: 50363, noTimestampsToken: 50364,
    specialTokenBegin: end, startOfPreviousToken: 50362, startOfTranscriptToken: 50258,
    timeTokenBegin: 50365, transcribeToken: 50360, translateToken: 50359, whitespaceToken: 220)
  let allLanguageTokens = Set(firstLanguage..<50359)
  private var pieces = [Data](repeating: Data(), count: end)
  private let languages: [String: Int]

  /// `languages` comes from the model's own generation_config.json, for example "<|te|>": 50299.
  init(file: URL, languages: [String: Int]) throws {
    self.languages = languages
    for line in try String(contentsOf: file, encoding: .utf8).split(separator: "\n") {
      let parts = line.split(separator: " ")
      if parts.count == 2, let id = Int(parts[1]), id < Self.end, let piece = Data(base64Encoded: String(parts[0])) {
        pieces[id] = piece
      }
    }
  }

  func decode(tokens: [Int]) -> String {
    String(decoding: tokens.filter { $0 < Self.end }.reduce(into: Data()) { $0.append(pieces[$1]) }, as: UTF8.self)
  }
  func convertIdToToken(_ id: Int) -> String? {
    id < Self.end ? decode(tokens: [id]) : languages.first { $0.value == id }?.key
  }
  func convertTokenToId(_ token: String) -> Int? {
    if let id = languages[token] { return id }
    switch token {
    case "<|endoftext|>": return Self.end
    case "<|startoftranscript|>": return 50258
    case "<|translate|>": return 50359
    case "<|transcribe|>": return 50360
    case "<|startofprev|>": return 50362
    case "<|nospeech|>": return 50363
    case "<|notimestamps|>": return 50364
    case "<|0.00|>": return 50365
    default: return pieces.firstIndex(of: Data(token.utf8))
    }
  }
  // Prompts are stored as ids and word timing is unused, so neither is needed.
  func encode(text: String) -> [Int] { [] }
  func splitToWordTokens(tokenIds: [Int]) -> (words: [String], wordTokens: [[Int]]) { ([], []) }
}

/// Turns speech into text on this device. Sound never leaves it.
actor SpeechReader {
  // "తెలుగు సంభాషణ. English words in English."
  private static let teluguPrompt = [220, 19135, 97, 36667, 228, 19135, 110, 36667, 223, 19135, 245, 36667, 223, 220, 19135, 116,
    19135, 224, 19135, 255, 19135, 122, 19135, 115, 19135, 96, 13, 3669, 2283, 294, 3669, 13]
  private let whisper: WhisperKit

  init(model: URL, words: URL) async throws {
    let config = try JSONSerialization.jsonObject(with: Data(contentsOf: model.appendingPathComponent("generation_config.json")))
    guard let languages = (config as? [String: Any])?["lang_to_id"] as? [String: Int] else { throw CocoaError(.fileReadCorruptFile) }
    whisper = try await WhisperKit(WhisperKitConfig(modelFolder: model.path, verbose: false, logLevel: .none, load: false, download: false))
    whisper.tokenizer = try WordList(file: words, languages: languages)
    whisper.textDecoder.isModelMultilingual = true
    try await whisper.loadModels()
  }

  struct Reading { let text: String, language: String }

  /// `telugu` forces Telugu, which is needed because Whisper often mistakes it for Hindi or Tamil.
  func read(_ sound: [Float], telugu: Bool) async throws -> Reading {
    let options = DecodingOptions(
      language: telugu ? "te" : nil, temperatureFallbackCount: 1, usePrefillPrompt: true, detectLanguage: !telugu,
      skipSpecialTokens: true, withoutTimestamps: true, promptTokens: telugu ? Self.teluguPrompt : nil)
    let results = try await whisper.transcribe(audioArray: sound, decodeOptions: options)
    return Reading(text: results.map(\.text).joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines),
                   language: results.first?.language ?? "")
  }
}
