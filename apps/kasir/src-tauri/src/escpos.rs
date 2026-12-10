//! Menerjemahkan baris struk (dibuat di @tm/core, receipt.ts) menjadi
//! perintah ESC/POS untuk printer thermal 58 mm, plus perintah buka laci.

use serde::Deserialize;

/// Lebar kertas 58 mm dengan font A: 32 karakter.
pub const WIDTH: usize = 32;

const ESC: u8 = 0x1B;
const GS: u8 = 0x1D;
const LF: u8 = 0x0A;

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
}

/// Sama persis dengan tipe `ReceiptLine` di TypeScript.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ReceiptLine {
    Text {
        text: String,
        #[serde(default)]
        align: Option<Align>,
        #[serde(default)]
        bold: Option<bool>,
        #[serde(default)]
        large: Option<bool>,
    },
    Divider,
    Logo,
    Feed {
        lines: u8,
    },
}

/// Printer thermal murah hanya aman dengan ASCII; huruf lain diganti '?'.
fn printable(text: &str) -> Vec<u8> {
    text.chars()
        .take(WIDTH)
        .map(|c| if (' '..='~').contains(&c) { c as u8 } else { b'?' })
        .collect()
}

/// Perintah ESC p: pulsa ke pin 2 konektor laci (RJ11 di printer).
pub fn drawer_kick() -> Vec<u8> {
    vec![ESC, b'p', 0, 25, 250]
}

pub fn encode(lines: &[ReceiptLine], open_drawer: bool) -> Vec<u8> {
    let mut out = vec![ESC, b'@']; // reset printer
    if open_drawer {
        // Laci dibuka di awal agar kasir bisa menyiapkan kembalian sambil struk tercetak.
        out.extend(drawer_kick());
    }
    for line in lines {
        match line {
            ReceiptLine::Text { text, align, bold, large } => {
                let align = align.unwrap_or_default();
                out.extend([ESC, b'a', align as u8]);
                if bold.unwrap_or(false) {
                    out.extend([ESC, b'E', 1]);
                }
                if large.unwrap_or(false) {
                    out.extend([GS, b'!', 0x11]);
                }
                out.extend(printable(text));
                out.push(LF);
                if large.unwrap_or(false) {
                    out.extend([GS, b'!', 0]);
                }
                if bold.unwrap_or(false) {
                    out.extend([ESC, b'E', 0]);
                }
            }
            ReceiptLine::Divider => {
                out.extend([ESC, b'a', 0]);
                out.extend(std::iter::repeat_n(b'-', WIDTH));
                out.push(LF);
            }
            ReceiptLine::Logo => {
                // Logo dicetak dari memori printer (NV image #1) bila sudah diunggah.
                // Unggah logo lewat Pengaturan Struk menyusul.
                out.extend([ESC, b'a', 1]);
                out.extend([0x1C, b'p', 1, 0]);
                out.extend([ESC, b'a', 0]);
            }
            ReceiptLine::Feed { lines } => {
                out.extend([ESC, b'd', *lines]);
            }
        }
    }
    out.extend([ESC, b'a', 0]);
    // Potong kertas sebagian (diabaikan oleh printer tanpa pisau).
    out.extend([GS, b'V', 66, 0]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(t: &str) -> ReceiptLine {
        ReceiptLine::Text { text: t.into(), align: None, bold: None, large: None }
    }

    #[test]
    fn starts_with_reset_and_ends_with_cut() {
        let bytes = encode(&[text("Halo")], false);
        assert_eq!(&bytes[..2], &[ESC, b'@']);
        assert_eq!(&bytes[bytes.len() - 4..], &[GS, b'V', 66, 0]);
        assert!(bytes.windows(5).any(|w| w == b"Halo\n"));
    }

    #[test]
    fn opens_drawer_only_when_asked() {
        let kick = drawer_kick();
        assert!(encode(&[], true).windows(kick.len()).any(|w| w == kick.as_slice()));
        assert!(!encode(&[], false).windows(kick.len()).any(|w| w == kick.as_slice()));
    }

    #[test]
    fn bold_center_and_divider() {
        let bytes = encode(
            &[
                ReceiptLine::Text { text: "TOKO".into(), align: Some(Align::Center), bold: Some(true), large: None },
                ReceiptLine::Divider,
            ],
            false,
        );
        assert!(bytes.windows(3).any(|w| w == [ESC, b'a', 1]));
        assert!(bytes.windows(3).any(|w| w == [ESC, b'E', 1]));
        assert!(bytes.windows(WIDTH).any(|w| w.iter().all(|b| *b == b'-')));
    }

    #[test]
    fn replaces_non_ascii_and_truncates() {
        assert_eq!(printable("Café"), b"Caf?".to_vec());
        assert_eq!(printable(&"x".repeat(40)).len(), WIDTH);
    }

    #[test]
    fn parses_lines_from_typescript_json() {
        let json = r#"[
            {"kind":"logo"},
            {"kind":"text","text":"TOTAL","bold":true},
            {"kind":"divider"},
            {"kind":"feed","lines":3}
        ]"#;
        let lines: Vec<ReceiptLine> = serde_json::from_str(json).unwrap();
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[3], ReceiptLine::Feed { lines: 3 });
    }
}
