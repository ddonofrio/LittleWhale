//! GPT-2 byte mapping and ordered BPE merges for Qwen3.5 pre-tokenized text.
//! The caller owns segmentation and decides how to handle special tokens.

use std::{collections::HashMap, io};
use crate::gguf::TokenizerData;

const MAX_SEGMENT_BYTES: usize = 4096;

pub struct ByteBpe {
    tokens: Vec<String>,
    normal: HashMap<String, u32>,
    merges: HashMap<(String, String), usize>,
    alphabet: [char; 256],
    eos: u32,
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn alphabet() -> [char; 256] {
    let mut additional = 256;
    std::array::from_fn(|i| {
        let n = i as u32;
        let scalar = match n {
            33..=126 | 161..=172 | 174..=255 => n,
            _ => {
                let current = additional;
                additional += 1;
                current
            }
        };
        char::from_u32(scalar).expect("GPT-2 byte symbols are valid Unicode scalars")
    })
}

impl ByteBpe {
    pub fn from_gguf(data: TokenizerData) -> io::Result<Self> {
        if data.tokens.len() != data.token_types.len() || data.eos as usize >= data.tokens.len() {
            return Err(invalid("Inconsistent tokenizer vocabulary"));
        }

        let normal = data.tokens.iter().zip(&data.token_types).enumerate()
            .filter(|(id, (_, ty))| **ty == 1 && *id != data.eos as usize)
            .map(|(id, (text, _))| (text.clone(), id as u32))
            .collect();
        let mut merges = HashMap::with_capacity(data.merges.len());
        for (rank, pair) in data.merges.iter().enumerate() {
            let (left, right) = pair.split_once(' ').ok_or_else(|| invalid("Malformed BPE merge"))?;
            if left.is_empty() || right.is_empty() || right.contains(' ') {
                return Err(invalid("Malformed BPE merge"));
            }
            // Keep the first rank if the input repeats a pair.
            merges.entry((left.to_owned(), right.to_owned())).or_insert(rank);
        }

        Ok(Self { tokens: data.tokens, normal, merges, alphabet: alphabet(), eos: data.eos })
    }

    /// Encodes one piece already split by the Qwen pre-tokenizer.
    pub fn encode_piece(&self, piece: &str) -> io::Result<Vec<u32>> {
        if piece.len() > MAX_SEGMENT_BYTES {
            return Err(invalid("Tokenizer piece exceeds the MVP limit"));
        }
        let mut symbols: Vec<String> = piece.bytes()
            .map(|byte| self.alphabet[byte as usize].to_string()).collect();

        loop {
            let Some((index, _)) = symbols.windows(2).enumerate().filter_map(|(index, pair)| {
                let key = (pair[0].clone(), pair[1].clone());
                self.merges.get(&key).map(|&rank| (index, rank))
            }).min_by_key(|&(index, rank)| (rank, index)) else { break; };
            let right = symbols.remove(index + 1);
            symbols[index].push_str(&right);
        }

        symbols.iter().map(|symbol| self.normal.get(symbol).copied()
            .ok_or_else(|| invalid("Byte-BPE piece is missing from the ordinary vocabulary")))
            .collect()
    }

    pub fn eos(&self) -> u32 {
        self.eos
    }

    /// Decodes a token to bytes, not text: a token may split a UTF-8 character.
    pub fn decode_bytes(&self, token: u32) -> io::Result<Vec<u8>> {
        let text = self.tokens.get(token as usize).ok_or_else(|| invalid("Token ID out of range"))?;
        if self.normal.get(text) != Some(&token) {
            return Err(invalid("Control tokens are not plain byte-BPE output"));
        }
        text.chars().map(|c| self.alphabet.iter().position(|&symbol| symbol == c)
            .map(|i| i as u8).ok_or_else(|| invalid("Invalid byte symbol in token"))).collect()
    }
}
