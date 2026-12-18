import Foundation
import Security
import CommonCrypto

struct PasswordStore {
 enum ValidationError: Error { case tooShort }
 let service: String
 private var query: [String: Any] {
  [kSecClass as String: kSecClassGenericPassword,
   kSecAttrService as String: service,
   kSecAttrAccount as String: "owner"]
 }

 func read() throws -> Data? {
  var request = query
  request[kSecReturnData as String] = true
  request[kSecMatchLimit as String] = kSecMatchLimitOne
  var result: CFTypeRef?
  let status = SecItemCopyMatching(request as CFDictionary, &result)
  if status == errSecItemNotFound { return nil }
  guard status == errSecSuccess, let value = result as? Data, value.count == 64 else {
   throw CocoaError(.fileReadCorruptFile)
  }
  return value
 }

 func matches(_ password: String, _ saved: Data) -> Bool {
  guard saved.count == 64, !password.isEmpty,
        let hash = derive(password, Data(saved.prefix(32))) else { return false }
  return zip(hash, saved.suffix(32)).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
 }

 func set(_ password: String) throws {
  guard password.count >= 8 else { throw ValidationError.tooShort }
  var bytes = [UInt8](repeating: 0, count: 32)
  guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess,
        let hash = derive(password, Data(bytes)) else { throw CocoaError(.fileWriteUnknown) }
  let value = Data(bytes) + hash
  let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: value] as CFDictionary)
  if status == errSecSuccess { return }
  guard status == errSecItemNotFound else { throw CocoaError(.fileWriteNoPermission) }
  var item = query
  item[kSecValueData as String] = value
  item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
  guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw CocoaError(.fileWriteNoPermission) }
 }

 func remove() throws {
  guard SecItemDelete(query as CFDictionary) == errSecSuccess else { throw CocoaError(.fileWriteNoPermission) }
 }

 private func derive(_ password: String, _ salt: Data) -> Data? {
  var hash = [UInt8](repeating: 0, count: 32)
  let input = Array(password.utf8)
  let result = input.withUnsafeBytes { inputBytes in
   salt.withUnsafeBytes { saltBytes in
    CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), inputBytes.baseAddress?.assumingMemoryBound(to: CChar.self), input.count,
      saltBytes.baseAddress?.assumingMemoryBound(to: UInt8.self), salt.count,
      CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), 600_000, &hash, 32)
   }
  }
  return result == kCCSuccess ? Data(hash) : nil
 }
}
