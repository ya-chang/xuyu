// src-tauri/src/store/secret.rs
// P2：API Key 落盘加密（Windows DPAPI）。
//
// 为什么用 DPAPI：加密密钥由 Windows 按当前用户+机器派生，用户无感、无需记口令，
// 换账号/换机器解不开——正好挡住「配置文件被拷走就泄露明文 Key」这类风险。
// 聊天记录/角色等仍是明文本地存储，这里只针对「API Key 明文落盘」这一高风险项。
//
// 实现：直接 FFI 到 crypt32 的 CryptProtectData / CryptUnprotectData（本机 Windows 专用）。
// 落盘格式：`dpapi:` + base64(密文)。未加前缀的旧值视为明文（向前兼容）。

#[cfg(windows)]
#[repr(C)]
struct DataBlob {
    cb_data: u32,
    pb_data: *mut u8,
}

#[cfg(windows)]
#[link(name = "crypt32")]
extern "system" {
    fn CryptProtectData(
        pdata_in: *const DataBlob,
        sz_data_descr: *const u16,
        p_optional_entropy: *const DataBlob,
        pv_reserved: *const core::ffi::c_void,
        p_prompt_struct: *const core::ffi::c_void,
        dw_flags: u32,
        pdata_out: *mut DataBlob,
    ) -> i32;
    fn CryptUnprotectData(
        pdata_in: *const DataBlob,
        ppsz_data_descr: *mut *mut u16,
        p_optional_entropy: *const DataBlob,
        pv_reserved: *const core::ffi::c_void,
        p_prompt_struct: *const core::ffi::c_void,
        dw_flags: u32,
        pdata_out: *mut DataBlob,
    ) -> i32;
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn LocalFree(h_mem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
}

#[cfg(windows)]
const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;
const PREFIX: &str = "dpapi:";

/// 加密一段明文（如 API Key），返回 `dpapi:` + base64(密文)。
#[cfg(windows)]
pub fn protect(plaintext: &str) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    if plaintext.is_empty() {
        return Ok(String::new());
    }
    // 防重复加密：已是 dpapi: 密文就原样返回，避免二次 protect。
    if plaintext.starts_with(PREFIX) {
        return Ok(plaintext.to_string());
    }
    let mut input = DataBlob {
        cb_data: plaintext.len() as u32,
        pb_data: plaintext.as_ptr() as *mut u8,
    };
    let mut output = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &mut input as *const DataBlob,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output as *mut DataBlob,
        )
    };
    if ok == 0 || output.pb_data.is_null() {
        return Err("DPAPI 加密失败".to_string());
    }
    let cipher = unsafe { std::slice::from_raw_parts(output.pb_data, output.cb_data as usize) }.to_vec();
    unsafe { LocalFree(output.pb_data as *mut core::ffi::c_void) };
    Ok(format!("{}{}", PREFIX, STANDARD.encode(cipher)))
}

/// 解密 `dpapi:`+base64 值；未带前缀的旧明文原样返回（向前兼容）。
#[cfg(windows)]
pub fn unprotect(stored: &str) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let Some(encoded) = stored.strip_prefix(PREFIX) else {
        return Ok(stored.to_string());
    };
    let cipher = STANDARD
        .decode(encoded)
        .map_err(|error| format!("密文 base64 解析失败: {}", error))?;
    let mut input = DataBlob {
        cb_data: cipher.len() as u32,
        pb_data: cipher.as_ptr() as *mut u8,
    };
    let mut output = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &mut input as *const DataBlob,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output as *mut DataBlob,
        )
    };
    if ok == 0 || output.pb_data.is_null() {
        return Err("DPAPI 解密失败（可能换了用户/机器）".to_string());
    }
    let plain = unsafe { std::slice::from_raw_parts(output.pb_data, output.cb_data as usize) }.to_vec();
    unsafe { LocalFree(output.pb_data as *mut core::ffi::c_void) };
    String::from_utf8(plain).map_err(|error| format!("解密结果不是合法 UTF-8: {}", error))
}

// 非 Windows 目标（如交叉编译检查）不支持 DPAPI，原样存取、不加密。
#[cfg(not(windows))]
pub fn protect(plaintext: &str) -> Result<String, String> {
    Ok(plaintext.to_string())
}
#[cfg(not(windows))]
pub fn unprotect(stored: &str) -> Result<String, String> {
    Ok(stored.to_string())
}

/// 可选字段加密：None 保持 None；加密失败时回退明文（不劣于旧行为，绝不阻断保存）。
pub fn protect_opt(value: &Option<String>) -> Option<String> {
    value
        .as_ref()
        .map(|key| protect(key).unwrap_or_else(|_| key.clone()))
}

/// 可选字段解密：None 保持 None；解密失败时回退原值（旧明文透传）。
pub fn unprotect_opt(value: &Option<String>) -> Option<String> {
    value
        .as_ref()
        .map(|key| unprotect(key).unwrap_or_else(|_| key.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_protect_unprotect() {
        let key = "sk-test-1234567890";
        let enc = protect(key).unwrap();
        assert_ne!(enc, key, "密文不应等于明文");
        assert!(enc.starts_with(PREFIX), "带 dpapi: 前缀");
        assert_eq!(unprotect(&enc).unwrap(), key);
    }

    #[test]
    fn unprotect_passes_legacy_plaintext_through() {
        assert_eq!(unprotect("sk-legacy-plain").unwrap(), "sk-legacy-plain");
    }

    #[test]
    fn empty_stays_empty() {
        assert_eq!(protect("").unwrap(), "");
    }
}
