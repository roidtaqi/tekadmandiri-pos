//! Menerjemahkan baris struk (dibuat di @tm/core, receipt.ts) menjadi
//! perintah ESC/POS, plus perintah buka laci. Perintah yang dipakai hanya yang
//! dikenal printer thermal 58 mm maupun printer dot matrix Epson TM-U220.

use serde::Deserialize;

/// Lebar bawaan (kertas 58 mm, font A): 32 karakter. Bisa diubah di Pengaturan Alat.
pub const DEFAULT_WIDTH: usize = 32;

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

/// Printer struk hanya aman dengan ASCII; huruf lain diganti '?'.
fn printable(text: &str, width: usize) -> Vec<u8> {
    text.chars()
        .take(width)
        .map(|c| {
            if (' '..='~').contains(&c) {
                c as u8
            } else {
                b'?'
            }
        })
        .collect()
}

/// Perintah ESC p: pulsa ke pin 2 konektor laci (RJ11 di printer).
pub fn drawer_kick() -> Vec<u8> {
    vec![ESC, b'p', 0, 25, 250]
}

pub fn encode(lines: &[ReceiptLine], open_drawer: bool, width: usize) -> Vec<u8> {
    let mut out = vec![ESC, b'@']; // reset printer
    if open_drawer {
        // Laci dibuka di awal agar kasir bisa menyiapkan kembalian sambil struk tercetak.
        out.extend(drawer_kick());
    }
    for line in lines {
        match line {
            ReceiptLine::Text {
                text,
                align,
                bold,
                large,
            } => {
                let align = align.unwrap_or_default();
                out.extend([ESC, b'a', align as u8]);
                let large = large.unwrap_or(false);
                if large {
                    // ESC ! (bukan GS !) supaya dikenal juga oleh printer dot matrix.
                    out.extend([ESC, b'!', 0x30]);
                }
                if bold.unwrap_or(false) {
                    out.extend([ESC, b'E', 1]);
                }
                let fit = if large { width / 2 } else { width };
                out.extend(printable(text, fit));
                out.push(LF);
                if bold.unwrap_or(false) {
                    out.extend([ESC, b'E', 0]);
                }
                if large {
                    out.extend([ESC, b'!', 0]);
                }
            }
            ReceiptLine::Divider => {
                out.extend([ESC, b'a', 0]);
                out.extend(std::iter::repeat_n(b'-', width));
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

/// Halaman tes dari Pengaturan Alat. Baris angka 1-48 sengaja tidak dipotong:
/// angka terakhir sebelum pindah baris = lebar struk yang pas untuk printer ini.
pub fn test_page(width: usize) -> Vec<u8> {
    let text = |t: &str| ReceiptLine::Text {
        text: t.into(),
        align: Some(Align::Center),
        bold: None,
        large: None,
    };
    let mut out = encode(
        &[
            ReceiptLine::Text {
                text: "TES PRINTER".into(),
                align: Some(Align::Center),
                bold: Some(true),
                large: None,
            },
            text("Aplikasi Kasir Tekad Mandiri"),
            ReceiptLine::Divider,
        ],
        false,
        width,
    );
    out.truncate(out.len() - 4); // lepas perintah potong kertas, dipasang lagi di akhir
    out.extend([ESC, b'a', 0]);
    out.extend(b"Angka terakhir di baris pertama:\n");
    let tens: String = (1..=48)
        .map(|i| {
            if i % 10 == 0 {
                char::from(b'0' + (i / 10) as u8)
            } else {
                ' '
            }
        })
        .collect();
    let ones: String = (1..=48)
        .map(|i| char::from(b'0' + (i % 10) as u8))
        .collect();
    // Baris puluhan dan satuan: kolom ke-33 terbaca "3" di atas "3".
    out.extend(tens.trim_end().as_bytes());
    out.push(LF);
    out.extend(ones.as_bytes());
    out.push(LF);
    out.extend(format!("Lebar diatur: {width} huruf\n").as_bytes());
    out.extend(std::iter::repeat_n(b'-', width));
    out.push(LF);
    out.extend([ESC, b'd', 3]);
    out.extend([GS, b'V', 66, 0]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(t: &str) -> ReceiptLine {
        ReceiptLine::Text {
            text: t.into(),
            align: None,
            bold: None,
            large: None,
        }
    }

    #[test]
    fn starts_with_reset_and_ends_with_cut() {
        let bytes = encode(&[text("Halo")], false, 32);
        assert_eq!(&bytes[..2], &[ESC, b'@']);
        assert_eq!(&bytes[bytes.len() - 4..], &[GS, b'V', 66, 0]);
        assert!(bytes.windows(5).any(|w| w == b"Halo\n"));
    }

    #[test]
    fn opens_drawer_only_when_asked() {
        let kick = drawer_kick();
        assert!(encode(&[], true, 32)
            .windows(kick.len())
            .any(|w| w == kick.as_slice()));
        assert!(!encode(&[], false, 32)
            .windows(kick.len())
            .any(|w| w == kick.as_slice()));
    }

    #[test]
    fn bold_center_and_divider() {
        let bytes = encode(
            &[
                ReceiptLine::Text {
                    text: "TOKO".into(),
                    align: Some(Align::Center),
                    bold: Some(true),
                    large: None,
                },
                ReceiptLine::Divider,
            ],
            false,
            32,
        );
        assert!(bytes.windows(3).any(|w| w == [ESC, b'a', 1]));
        assert!(bytes.windows(3).any(|w| w == [ESC, b'E', 1]));
        assert!(bytes.windows(32).any(|w| w.iter().all(|b| *b == b'-')));
    }

    #[test]
    fn replaces_non_ascii_and_truncates() {
        assert_eq!(printable("Café", 32), b"Caf?".to_vec());
        assert_eq!(printable(&"x".repeat(50), 32).len(), 32);
        assert_eq!(printable(&"x".repeat(50), 40).len(), 40);
    }

    #[test]
    fn divider_follows_the_width() {
        let bytes = encode(&[ReceiptLine::Divider], false, 40);
        assert!(bytes
            .windows(41)
            .any(|w| w[..40].iter().all(|b| *b == b'-') && w[40] == LF));
        assert!(!bytes.windows(41).any(|w| w.iter().all(|b| *b == b'-')));
    }

    #[test]
    fn large_text_uses_esc_bang() {
        let line = ReceiptLine::Text {
            text: "x".repeat(40),
            align: None,
            bold: None,
            large: Some(true),
        };
        let bytes = encode(&[line], false, 32);
        assert!(bytes.windows(3).any(|w| w == [ESC, b'!', 0x30]));
        assert!(!bytes.windows(2).any(|w| w == [GS, b'!']));
        assert!(bytes
            .windows(17)
            .any(|w| w[..16].iter().all(|b| *b == b'x') && w[16] == LF));
    }

    #[test]
    fn test_page_has_an_uncut_ruler() {
        let bytes = test_page(33);
        let ruler: Vec<u8> = (1..=48).map(|i| b'0' + (i % 10) as u8).collect();
        assert!(bytes.windows(48).any(|w| w == ruler.as_slice()));
        assert!(bytes.windows(9).any(|w| w == b"33 huruf\n"));
        assert_eq!(&bytes[bytes.len() - 4..], &[GS, b'V', 66, 0]);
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
