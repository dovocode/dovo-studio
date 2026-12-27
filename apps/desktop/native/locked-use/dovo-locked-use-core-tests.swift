import Foundation

// Run by scripts/packaging/locked-use.test.mjs. Reads cases on stdin and prints what Swift decides,
// so the test can compare it with the TypeScript rules and with real Ed25519 signatures.

struct SpendCase: Decodable {
  let enrollment: Enrollment
  let request: GrantRequest
  let now: String
  let validSignature: Bool
  let spentNonce: String?
}

@main struct CoreTests {
  static func json(_ value: Any) -> String {
    let data = try! JSONSerialization.data(
      withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed, .withoutEscapingSlashes])
    return String(decoding: data, as: UTF8.self)
  }
  static func outcome(_ work: () throws -> Any) -> [String: Any] {
    do { return ["ok": try work()] } catch { return ["error": error.localizedDescription] }
  }

  static func main() throws {
    let input = try JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile())
    let cases = input as! [String: Any]
    let rules = cases["rules"] as! [[String: Any]]
    let spends = try JSONDecoder().decode(
      [SpendCase].self, from: JSONSerialization.data(withJSONObject: cases["spends"]!))
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]

    let output: [String: Any] = [
      "adding": rules.map { rule in outcome { try UnlockRule.adding(LockedUse.rule, to: rule) } },
      "removing": rules.map { rule in
        outcome { try UnlockRule.removing(LockedUse.rule, from: rule) }
      },
      "payloads": spends.map { $0.request.challenge.canonicalPayload },
      "spends": spends.map { entry in
        outcome {
          let now = formatter.date(from: entry.now)!
          var state = BrokerState(enrollments: [entry.enrollment])
          if let nonce = entry.spentNonce { state.spentNonces[nonce] = now.addingTimeInterval(60) }
          let next = try state.spending(entry.request, now: now) { key, signature, message in
            key.count == 32 && signature.count == 64 && !message.isEmpty && entry.validSignature
          }
          // A second use must fail even after the first grant closes and the broker restarts.
          var reopened = try JSONDecoder().decode(
            BrokerState.self, from: JSONEncoder().encode(next))
          reopened.openGrantId = nil
          let replay = try? reopened.spending(entry.request, now: now) { _, _, _ in true }
          return ["grant": next.openGrantId ?? "", "replayed": replay != nil]
        }
      },
      "readiness": readiness(),
    ]
    print(json(output))
  }

  static func readiness() -> [String: Bool] {
    let now = Date(timeIntervalSince1970: 1_000_000)
    let ready = GrantReadiness(
      armedUntil: now + 10, lastHeartbeat: now, privacyLive: true, expiresAt: now + 300, userID: 501)
    var consumed = ready
    consumed.consumedAt = now
    func allows(_ change: (inout GrantReadiness) -> Void, user: UInt32? = 501) -> Bool {
      var value = ready
      change(&value)
      return value.allowsUnlock(now: now, consoleUserID: user)
    }
    return [
      "ready": allows { _ in },
      "notArmed": allows { $0.armedUntil = nil },
      "armExpired": allows { $0.armedUntil = now },
      "noPrivacyScreen": allows { $0.privacyLive = false },
      "neverReported": allows { $0.lastHeartbeat = nil },
      "staleHeartbeat": allows { $0.lastHeartbeat = now - 2 },
      "consumed": allows { $0.consumedAt = now },
      "closing": allows { $0.closing = true },
      "expired": allows { $0.expiresAt = now },
      "otherUser": allows({ _ in }, user: 502),
      "noConsoleUser": allows({ _ in }, user: nil),
      "locksWithGuard": ready.mustLock(now: now + 2),
      "locksWithoutGuard": ready.mustLock(now: now + 3),
      "unusedLockIsFinal": ready.lockIsFinal(now: now),
      "lockIsFinalWhileOpening": consumed.lockIsFinal(now: now + 4),
      "lockIsFinalAfterOpening": consumed.lockIsFinal(now: now + 5),
    ]
  }
}
