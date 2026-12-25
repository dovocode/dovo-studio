import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// Chooses the address of a paired computer before anything is sent. The keyboard has no Dovo
/// Connect tunnel, so only HTTP and HTTPS addresses on a LAN or VPN are usable.
struct KeyboardRuntimeRoute {
  enum Failure: LocalizedError, Equatable {
    case connectOnly
    case unreachable

    var errorDescription: String? {
      switch self {
      case .connectOnly:
        return "This computer uses Dovo Connect. Continue in Dovo Studio."
      case .unreachable:
        return "Cannot reach this computer. Check your LAN or VPN, or continue in Dovo Studio."
      }
    }
  }

  static let alternateHeadStart: UInt64 = 250_000_000
  static let probeTimeout: TimeInterval = 3

  let savedAddress: URL?
  let alternates: [URL]
  let runtimeId: String?

  init(address: String, alternateAddresses: [String]?, runtimeId: String?) {
    let saved = Self.directAddress(address)
    var seen = Set([saved].compactMap { $0?.absoluteString })
    savedAddress = saved
    alternates = (alternateAddresses ?? []).prefix(16).compactMap(Self.directAddress).filter {
      seen.insert($0.absoluteString).inserted
    }
    self.runtimeId = runtimeId.flatMap { $0.isEmpty ? nil : $0 }
  }

  /// An alternate address is usable only when the computer's identity can be checked.
  var isDirect: Bool { savedAddress != nil || (runtimeId != nil && !alternates.isEmpty) }

  /// The probe reports the identity a computer publishes, without receiving a device token.
  /// Resolve once per action: a request that may have arrived is never repeated on another route.
  func resolve(
    probe: @escaping @Sendable (URL) async -> String? = KeyboardRuntimeRoute.publishedRuntimeId
  ) async throws -> URL {
    guard isDirect else { throw Failure.connectOnly }
    guard let runtimeId else {
      // A catalog from an older app has no identity to compare, so only its saved address is used.
      guard let savedAddress else { throw Failure.connectOnly }
      return savedAddress
    }
    let headStart = savedAddress == nil ? 0 : Self.alternateHeadStart
    let candidates =
      [savedAddress].compactMap { $0 }.map { (url: $0, delay: UInt64(0)) }
      + alternates.map { (url: $0, delay: headStart) }
    let verified = await withTaskGroup(of: URL?.self) { group -> URL? in
      for candidate in candidates {
        group.addTask {
          if candidate.delay > 0 { try? await Task.sleep(nanoseconds: candidate.delay) }
          guard !Task.isCancelled else { return nil }
          return await probe(candidate.url) == runtimeId ? candidate.url : nil
        }
      }
      for await url in group {
        guard let url else { continue }
        group.cancelAll()
        return url
      }
      return nil
    }
    guard let verified else { throw Failure.unreachable }
    return verified
  }

  static func directAddress(_ value: String) -> URL? {
    guard
      let url = URL(string: value.trimmingCharacters(in: CharacterSet(charactersIn: "/ \n"))),
      let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
      let host = url.host?.lowercased(), !host.isEmpty,
      !host.hasSuffix(".p2p.invalid"),
      url.user == nil, url.password == nil
    else { return nil }
    return url
  }

  @Sendable static func publishedRuntimeId(_ base: URL) async -> String? {
    let request = URLRequest(
      url: base.appendingPathComponent("health"),
      cachePolicy: .reloadIgnoringLocalCacheData,
      timeoutInterval: probeTimeout
    )
    guard
      let (data, response) = try? await KeyboardRuntimeSession.shared.data(for: request),
      (response as? HTTPURLResponse)?.statusCode == 200,
      let health = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      health["service"] as? String == "dovo-runtime"
    else { return nil }
    return health["runtimeId"] as? String
  }
}

/// A redirect could move a device token to a computer that was never verified.
final class KeyboardRuntimeSession: NSObject, URLSessionTaskDelegate {
  static let shared = URLSession(
    configuration: .ephemeral, delegate: KeyboardRuntimeSession(), delegateQueue: nil)

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}
