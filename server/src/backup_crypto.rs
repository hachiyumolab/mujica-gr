// バックアップの暗号化（パスフレーズ）。暗号は自作せず、実績のあるライブラリ（RustCrypto）を使う。
//
// - 鍵の作り方：Argon2id（パスフレーズ + ランダムな salt → 32 バイトの鍵）。わざと時間とメモリを使う作りで、パスフレーズを総当たりで試す攻撃を遅くする。
// - 暗号：XChaCha20-Poly1305（認証付き暗号）。24 バイトのランダムなナンスを、暗号化のたびに作る。
//   認証付きなので、パスフレーズが違うときも、ファイルが 1 バイトでも書き換えられたときも、復号に失敗する（黙って別の中身にならない）。
// - ファイルの形：JSON の封筒（`format` が先頭）。中身は base64。ヘッダー（形式・版・鍵の作り方・salt・暗号の名前）は、認証の対象（AAD）にして、
//   書き換えられたら復号できないようにする。
//
// 戻す側は、ファイルの中に書かれた鍵の作り方の数字を使うので、のちに強くしても、古いファイルを読める。ただし、悪意のあるファイルが
// 巨大なメモリを要求できないように、数字には上限を設ける。

use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD, Engine};
use chacha20poly1305::{
    aead::{Aead, Generate, Payload},
    Key, KeyInit, XChaCha20Poly1305, XNonce,
};
use serde::{Deserialize, Serialize};

pub const ENCRYPTED_FORMAT: &str = "mujica-server-encrypted";
const VERSION: u32 = 1;
const KDF_NAME: &str = "argon2id";
const CIPHER_NAME: &str = "xchacha20poly1305";
/// 新しく暗号化するときの、パスフレーズの最短の文字数
pub const MIN_PASSPHRASE_CHARS: usize = 8;

/// 鍵の作り方の数字（Argon2id）
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct KdfParams {
    /// 使うメモリ（KiB）
    pub m_kib: u32,
    /// 繰り返しの回数
    pub t: u32,
    /// 並列の数
    pub p: u32,
}

impl KdfParams {
    /// ふだんの暗号化に使う数字。メモリ 64 MiB・3 回。1 回の鍵づくりに、1 秒ほどかかる（総当たりを遅くするため、わざと）
    pub const STANDARD: Self = Self { m_kib: 64 * 1024, t: 3, p: 1 };
}

#[derive(Debug, PartialEq)]
pub enum CryptoError {
    /// パスフレーズが短い
    Weak,
    /// パスフレーズが違うか、ファイルが壊れている（この 2 つは、区別できない）
    WrongOrDamaged,
    /// 読めない形式（知らない版・暗号・不正な数字など）
    Unsupported(&'static str),
    /// 暗号化に失敗した（ふつうは起きない）
    Failed(String),
}

#[derive(Serialize, Deserialize)]
struct Kdf {
    name: String,
    m_kib: u32,
    t: u32,
    p: u32,
    salt: String,
}

// 項目の順番は、そのまま書き出される。`format` を先頭にして、暗号化されたファイルだと、先頭を見るだけで分かるようにする
#[derive(Serialize, Deserialize)]
struct Envelope {
    format: String,
    version: u32,
    kdf: Kdf,
    cipher: String,
    nonce: String,
    data: String,
}

impl Envelope {
    /// 認証の対象にするヘッダー。書き換えられたら、復号に失敗する
    fn header(&self) -> Vec<u8> {
        format!(
            "{}|{}|{}|{}|{}|{}|{}|{}",
            self.format, self.version, self.kdf.name, self.kdf.m_kib, self.kdf.t, self.kdf.p, self.kdf.salt, self.cipher
        )
        .into_bytes()
    }
}

/// 暗号化されたバックアップか（先頭を見るだけ。巨大なファイルを、全部は読まない）
pub fn is_encrypted(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(96)];
    let text = String::from_utf8_lossy(head);
    text.trim_start().starts_with(&format!("{{\"format\":\"{ENCRYPTED_FORMAT}\""))
}

/// ランダムなバイト列（N は 32 以下）。ナンスや salt に使う
fn random_bytes<const N: usize>() -> [u8; N] {
    let source = Key::generate();
    let mut out = [0u8; N];
    out.copy_from_slice(&source.as_slice()[..N]);
    out
}

fn derive_key(passphrase: &str, salt: &[u8], params: KdfParams) -> Result<[u8; 32], CryptoError> {
    let argon_params = Params::new(params.m_kib, params.t, params.p, Some(32)).map_err(|_| CryptoError::Unsupported("鍵の作り方の数字が正しくありません"))?;
    let mut key = [0u8; 32];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, argon_params)
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|e| CryptoError::Failed(format!("鍵を作れません: {e}")))?;
    Ok(key)
}

/// 暗号化して、封筒（JSON）のバイト列にする
pub fn encrypt(plain: &[u8], passphrase: &str, params: KdfParams) -> Result<Vec<u8>, CryptoError> {
    if passphrase.chars().count() < MIN_PASSPHRASE_CHARS {
        return Err(CryptoError::Weak);
    }
    let salt: [u8; 16] = random_bytes();
    let nonce: [u8; 24] = random_bytes();
    let mut envelope = Envelope {
        format: ENCRYPTED_FORMAT.into(),
        version: VERSION,
        kdf: Kdf { name: KDF_NAME.into(), m_kib: params.m_kib, t: params.t, p: params.p, salt: STANDARD.encode(salt) },
        cipher: CIPHER_NAME.into(),
        nonce: STANDARD.encode(nonce),
        data: String::new(),
    };
    let key = derive_key(passphrase, &salt, params)?;
    let cipher = XChaCha20Poly1305::new(Key::from_slice(&key));
    let encrypted = cipher
        .encrypt(XNonce::from_slice(&nonce), Payload { msg: plain, aad: &envelope.header() })
        .map_err(|_| CryptoError::Failed("暗号化に失敗しました".into()))?;
    envelope.data = STANDARD.encode(encrypted);
    serde_json::to_vec(&envelope).map_err(|e| CryptoError::Failed(e.to_string()))
}

/// 封筒（JSON）を復号する。パスフレーズが違う、または、1 バイトでも書き換えられていれば、WrongOrDamaged
pub fn decrypt(bytes: &[u8], passphrase: &str) -> Result<Vec<u8>, CryptoError> {
    let envelope: Envelope = serde_json::from_slice(bytes).map_err(|_| CryptoError::Unsupported("暗号化されたバックアップを読み込めません"))?;
    if envelope.format != ENCRYPTED_FORMAT || envelope.version != VERSION {
        return Err(CryptoError::Unsupported("このバージョンでは読み込めない形式の、暗号化されたバックアップです"));
    }
    if envelope.kdf.name != KDF_NAME || envelope.cipher != CIPHER_NAME {
        return Err(CryptoError::Unsupported("このバージョンでは読み込めない暗号の方式です"));
    }
    // 悪意のあるファイルが、巨大なメモリや時間を要求できないように、数字に上限を設ける
    let KdfParams { m_kib, t, p } = KdfParams { m_kib: envelope.kdf.m_kib, t: envelope.kdf.t, p: envelope.kdf.p };
    if !(8..=256 * 1024).contains(&m_kib) || !(1..=10).contains(&t) || !(1..=4).contains(&p) {
        return Err(CryptoError::Unsupported("鍵の作り方の数字が、受け付けられる範囲の外です"));
    }
    let salt = STANDARD.decode(&envelope.kdf.salt).ok().filter(|s| (8..=64).contains(&s.len())).ok_or(CryptoError::Unsupported("暗号化されたバックアップが壊れています"))?;
    let nonce = STANDARD.decode(&envelope.nonce).ok().filter(|n| n.len() == 24).ok_or(CryptoError::Unsupported("暗号化されたバックアップが壊れています"))?;
    let data = STANDARD.decode(&envelope.data).map_err(|_| CryptoError::Unsupported("暗号化されたバックアップが壊れています"))?;
    let key = derive_key(passphrase, &salt, KdfParams { m_kib, t, p })?;
    XChaCha20Poly1305::new(Key::from_slice(&key))
        .decrypt(XNonce::from_slice(&nonce), Payload { msg: &data, aad: &envelope.header() })
        .map_err(|_| CryptoError::WrongOrDamaged)
}

#[cfg(test)]
mod tests {
    use super::*;

    // テストは、速く終わるように、小さい数字で鍵を作る（数字は、ファイルに書かれるので、読み戻しの確認は、ふだんと同じ）
    const FAST: KdfParams = KdfParams { m_kib: 8, t: 1, p: 1 };

    #[test]
    fn 暗号化して復号すると元に戻り_暗号化のたびに違う中身になる() {
        let plain = "プレイリスト「ドライブ」と再生の記録".as_bytes();
        let first = encrypt(plain, "correct horse battery", FAST).unwrap();
        let second = encrypt(plain, "correct horse battery", FAST).unwrap();
        assert_ne!(first, second, "salt とナンスが、毎回ランダム");
        assert_eq!(decrypt(&first, "correct horse battery").unwrap(), plain);
        assert_eq!(decrypt(&second, "correct horse battery").unwrap(), plain);
        // 平文は、ファイルの中に見えない
        assert!(!String::from_utf8_lossy(&first).contains("ドライブ"));
    }

    #[test]
    fn 暗号化されたファイルは_先頭だけで見分けられる() {
        let encrypted = encrypt(b"{}", "passphrase-1", FAST).unwrap();
        assert!(is_encrypted(&encrypted));
        assert!(is_encrypted(format!("  \n{}", String::from_utf8(encrypted).unwrap()).as_bytes()));
        assert!(!is_encrypted(br#"{"format":"mujica-server","version":1}"#));
        assert!(!is_encrypted(b""));
        assert!(!is_encrypted(b"not json"));
    }

    #[test]
    fn パスフレーズが違うと復号できない() {
        let encrypted = encrypt(b"secret", "right passphrase", FAST).unwrap();
        assert_eq!(decrypt(&encrypted, "wrong passphrase"), Err(CryptoError::WrongOrDamaged));
        assert_eq!(decrypt(&encrypted, ""), Err(CryptoError::WrongOrDamaged));
        // 大文字と小文字、前後の空白も、別のパスフレーズ
        assert_eq!(decrypt(&encrypted, "Right passphrase"), Err(CryptoError::WrongOrDamaged));
        assert_eq!(decrypt(&encrypted, "right passphrase "), Err(CryptoError::WrongOrDamaged));
    }

    #[test]
    fn 中身もヘッダーも_1_か所でも書き換えられたら復号できない() {
        let encrypted = String::from_utf8(encrypt(b"secret data", "right passphrase", FAST).unwrap()).unwrap();
        let value: serde_json::Value = serde_json::from_str(&encrypted).unwrap();
        // 暗号文の 1 文字を変える
        let mut data = value["data"].as_str().unwrap().to_owned();
        let first = if data.starts_with('A') { 'B' } else { 'A' };
        data.replace_range(0..1, &first.to_string());
        let mut tampered = value.clone();
        tampered["data"] = data.into();
        assert_eq!(decrypt(&serde_json::to_vec(&tampered).unwrap(), "right passphrase"), Err(CryptoError::WrongOrDamaged));
        // ヘッダー（鍵の作り方の数字）を変える。上限の内側で、別の数字にしても、鍵が変わり、認証にも失敗する
        let mut other = value.clone();
        other["kdf"]["t"] = 2.into();
        assert_eq!(decrypt(&serde_json::to_vec(&other).unwrap(), "right passphrase"), Err(CryptoError::WrongOrDamaged));
        let mut salt = value.clone();
        salt["kdf"]["salt"] = STANDARD.encode([7u8; 16]).into();
        assert_eq!(decrypt(&serde_json::to_vec(&salt).unwrap(), "right passphrase"), Err(CryptoError::WrongOrDamaged));
    }

    #[test]
    fn 短いパスフレーズでは暗号化しない() {
        assert_eq!(encrypt(b"x", "short", FAST), Err(CryptoError::Weak));
        assert!(encrypt(b"x", "12345678", FAST).is_ok());
        // 文字数で数える（日本語の 8 文字も、受け付ける）
        assert!(encrypt(b"x", "ひらがなのぱすふれ", FAST).is_ok());
    }

    #[test]
    fn 巨大なメモリを要求する数字や_知らない方式は_鍵を作る前に断る() {
        let encrypted = String::from_utf8(encrypt(b"x", "passphrase-1", FAST).unwrap()).unwrap();
        let value: serde_json::Value = serde_json::from_str(&encrypted).unwrap();
        for (path, bad) in [("m_kib", serde_json::json!(4_000_000)), ("t", serde_json::json!(1000)), ("p", serde_json::json!(64))] {
            let mut changed = value.clone();
            changed["kdf"][path] = bad;
            assert!(matches!(decrypt(&serde_json::to_vec(&changed).unwrap(), "passphrase-1"), Err(CryptoError::Unsupported(_))), "{path}");
        }
        let mut version = value.clone();
        version["version"] = 99.into();
        assert!(matches!(decrypt(&serde_json::to_vec(&version).unwrap(), "passphrase-1"), Err(CryptoError::Unsupported(_))));
        let mut cipher = value.clone();
        cipher["cipher"] = "rot13".into();
        assert!(matches!(decrypt(&serde_json::to_vec(&cipher).unwrap(), "passphrase-1"), Err(CryptoError::Unsupported(_))));
        assert!(matches!(decrypt(b"not json", "passphrase-1"), Err(CryptoError::Unsupported(_))));
    }

    #[test]
    fn ふだんの数字は_強い設定で_ファイルに書かれる() {
        assert_eq!(KdfParams::STANDARD, KdfParams { m_kib: 65536, t: 3, p: 1 });
        let encrypted = encrypt(b"x", "passphrase-1", FAST).unwrap();
        let value: serde_json::Value = serde_json::from_slice(&encrypted).unwrap();
        assert_eq!(value["kdf"]["name"], "argon2id");
        assert_eq!(value["cipher"], "xchacha20poly1305");
        assert_eq!(value["kdf"]["m_kib"], 8);
    }
}
