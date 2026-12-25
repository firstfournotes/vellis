//! `analyze_wav_waveform` command — the 8kHz envelope of a wav file
//! (requirements.md #50 契約⑯).
//!
//! `extract_waveform_audio`(mov)と違って**バイト列は返さない** ―― wav は無圧縮で、
//! 2時間の 44.1kHz ステレオは 1.27GB ある。丸ごと WebView に渡す道が無いので、
//! ここで 8kHz の包絡まで落としてから `tauri::ipc::Response` に載せる(応答の
//! レイアウトは `wav_waveform` のモジュール doc と acceptance_req50.rs が正本)。
//!
//! 読み方も違う。`fmt `/`data` の位置決めはチャンクヘッダを 8 バイトずつ辿るだけ・
//! `data` は数 MiB ずつ読んで解析器へ流す ―― ファイルの大きさに関わらず、常駐する
//! のは応答そのものだけになる。
//!
//! ssh の wav も同じ道で読む(要件133 契約14): ほかの読み取りが先・読む量(ファイルの
//! 大きさ)が `limit` を超えたら読まずに量を返す。root 照合をここで行わないのは追補d(2) の
//! 判断で、既存の `vellis-asset:` 経路と同じ扱いにする(その窓で開いていない ssh の
//! ホストを断るのも同じ=要件133 契約10)。

use crate::fs::provider::FileProvider;
use crate::fs::uri::Uri;
use crate::wav_spectrum::SpectrumWav;
use crate::wav_waveform::{
    check_riff_magic, chunk_advance, chunk_header, parse_fmt, usable_frames, WavDecimator,
    WavFormat, NO_AUDIO, UNREADABLE, WAV_WAVEFORM_MAX_RETAINED_SAMPLES,
};

use super::asset::window_may_read;
use super::asset_load::stoppable;
use super::waveform::confirm_reading;
use super::AppState;

/// `data` を読む塊の大きさ(4 MiB)。解析器は塊の切れ目に依存しないので、これは
/// 「一度に常駐するバイト数」を決めるだけの値。
const READ_CHUNK_LEN: u64 = 4 * 1024 * 1024;

/// `fmt ` として読み込む上限。宣言サイズはファイル由来なので、壊れた値がそのまま
/// 巨大な確保にならないよう頭を押さえる(EXTENSIBLE でも 40 バイト)。
const MAX_FMT_BYTES: u64 = 4096;

/// チャンク走査の打ち切り。まともな wav の最上位チャンクは数個で、これを超えるのは
/// ヘッダが壊れて前進が止まらない形だけ。
const MAX_CHUNKS: usize = 4096;

/// wav の 8kHz 包絡(レーンごとの標本と粗レベル)。`load`・`limit` は `extract_waveform_audio` と同じ。
#[tauri::command]
pub async fn analyze_wav_waveform(
    uri: String,
    load: Option<String>,
    limit: Option<u64>,
    window: tauri::Window<impl tauri::Runtime>,
    state: tauri::State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    stoppable(&window, load.as_deref(), async {
        let parsed = Uri::parse(&uri).map_err(|_| UNREADABLE.to_string())?;
        if !window_may_read(&state, window.label(), &parsed).await {
            return Err(UNREADABLE.to_string());
        }
        let provider = state
            .fs_registry
            .resolve_after_others(&parsed)
            .map_err(|_| UNREADABLE.to_string())?;
        let provider = provider.as_ref();

        let audio = locate_audio(provider, &parsed).await?;
        let mut decimator = WavDecimator::new(audio.format, audio.frames, WAV_WAVEFORM_MAX_RETAINED_SAMPLES)?;
        confirm_reading(audio.file_size, limit)?;
        read_audio(provider, &parsed, &audio, |chunk| decimator.push(chunk)).await?;
        Ok(tauri::ipc::Response::new(decimator.finish()))
    })
    .await
}

/// The audio of a wav file for the spectrum band (requirements.md #91 contract 3): a 16-bit PCM WAV at 32 kHz
/// (see `crate::wav_spectrum`), built from the `data` chunk read in pieces like the waveform's. Reached through
/// `extract_waveform_audio` (no new command); the rejections are the waveform's words plus `too-large` for an output
/// a WAV header cannot hold.
pub(super) async fn wav_spectrum_audio(
    provider: &dyn FileProvider,
    uri: &Uri,
    limit: Option<u64>,
) -> Result<Vec<u8>, String> {
    let audio = locate_audio(provider, uri).await?;
    let mut wav = SpectrumWav::new(audio.format, audio.frames)?;
    confirm_reading(audio.file_size, limit)?;
    read_audio(provider, uri, &audio, |chunk| wav.push(chunk)).await?;
    Ok(wav.finish())
}

/// wav の音声の在りか。
struct WavAudio {
    format: WavFormat,
    data_start: u64,
    frames: u64,
    file_size: u64,
}

/// 見出しだけを読んで、音声の形と在りかを調べる。
async fn locate_audio(provider: &dyn FileProvider, uri: &Uri) -> Result<WavAudio, String> {
    let file_size = provider
        .stat(uri)
        .await
        .map_err(|_| UNREADABLE.to_string())?
        .size
        .ok_or_else(|| NO_AUDIO.to_string())?;

    let head = read_exact_at(provider, uri, 0, 12).await?;
    check_riff_magic(&head)?;

    let (format, data_start, declared) = locate(provider, uri, file_size).await?;
    let frames = usable_frames(&format, declared, file_size.saturating_sub(data_start));
    if frames == 0 {
        return Err(NO_AUDIO.to_string());
    }
    Ok(WavAudio { format, data_start, frames, file_size })
}

/// `data` を塊ごとに読んで `push` へ流す。
async fn read_audio(
    provider: &dyn FileProvider,
    uri: &Uri,
    audio: &WavAudio,
    mut push: impl FnMut(&[u8]),
) -> Result<(), String> {
    let mut remaining = audio.frames * audio.format.bytes_per_frame() as u64;
    let mut at = audio.data_start;
    while remaining > 0 {
        let want = remaining.min(READ_CHUNK_LEN);
        let chunk = provider
            .read_range(uri, at, want)
            .await
            .map_err(|_| UNREADABLE.to_string())?;
        // 短い読みは実体がそこで尽きたということ ―― 読めたぶんまでで打ち切る
        // (切り詰めファイルの fail-open と同じ扱い)。
        if chunk.is_empty() {
            break;
        }
        let read = chunk.len() as u64;
        push(&chunk);
        at += read;
        remaining -= read.min(remaining);
    }
    Ok(())
}

/// `fmt ` と `data` をチャンクヘッダだけ辿って見つける。
async fn locate(
    provider: &dyn FileProvider,
    uri: &Uri,
    total: u64,
) -> Result<(WavFormat, u64, u64), String> {
    let mut at = 12u64;
    let mut format: Option<WavFormat> = None;
    let mut data: Option<(u64, u64)> = None;

    for _ in 0..MAX_CHUNKS {
        if at + 8 > total {
            break;
        }
        let header = read_exact_at(provider, uri, at, 8).await?;
        let (id, size) = match chunk_header(&header) {
            Some(header) => header,
            None => break,
        };
        let payload_start = at + 8;
        if &id == b"fmt " && format.is_none() {
            let payload = provider
                .read_range(uri, payload_start, size.min(MAX_FMT_BYTES))
                .await
                .map_err(|_| UNREADABLE.to_string())?;
            format = Some(parse_fmt(&payload)?);
        } else if &id == b"data" && data.is_none() {
            data = Some((payload_start, size));
        }
        if format.is_some() && data.is_some() {
            break;
        }
        at = match at.checked_add(chunk_advance(size)) {
            Some(next) => next,
            None => break,
        };
    }

    match (format, data) {
        (Some(format), Some((start, size))) => Ok((format, start, size)),
        _ => Err(NO_AUDIO.to_string()),
    }
}

/// `len` バイトきっちり読む(足りなければ構造が読めない=no-audio)。
async fn read_exact_at(
    provider: &dyn FileProvider,
    uri: &Uri,
    at: u64,
    len: u64,
) -> Result<Vec<u8>, String> {
    let bytes = provider
        .read_range(uri, at, len)
        .await
        .map_err(|_| UNREADABLE.to_string())?;
    if (bytes.len() as u64) < len {
        return Err(NO_AUDIO.to_string());
    }
    Ok(bytes)
}
