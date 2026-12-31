export const MASTER_SAMPLE_RATE = 48000;

export interface AudioBufferPCM {
  sampleRate: number;
  channels: number;
  length: number; // frames per channel
  left: Float32Array;
  right: Float32Array;
}

/**
 * Decodes PCM16 or IEEE Float32 WAV bytes into normalized [-1, 1] stereo Float32 channels.
 */
export function decodeWav(bytes: Uint8Array): AudioBufferPCM {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
  if (riff !== "RIFF" || wave !== "WAVE") {
    throw new Error("Invalid WAV header: expected RIFF/WAVE.");
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = MASTER_SAMPLE_RATE;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;

    if (chunkId === "fmt ") {
      audioFormat = view.getUint16(bodyStart, true);
      numChannels = view.getUint16(bodyStart + 2, true);
      sampleRate = view.getUint32(bodyStart + 4, true);
      bitsPerSample = view.getUint16(bodyStart + 14, true);
    } else if (chunkId === "data") {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, bytes.byteLength - bodyStart);
      break;
    }

    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset === -1) {
    throw new Error("WAV file missing data chunk.");
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameSize = bytesPerSample * numChannels;
  const numFrames = Math.floor(dataSize / frameSize);
  const left = new Float32Array(numFrames);
  const right = new Float32Array(numFrames);

  for (let i = 0; i < numFrames; i++) {
    const base = dataOffset + i * frameSize;
    const readSample = (ch: number): number => {
      const pos = base + ch * bytesPerSample;
      if (audioFormat === 3 && bitsPerSample === 32) {
        return view.getFloat32(pos, true);
      }
      if (bitsPerSample === 16) {
        return view.getInt16(pos, true) / 32768;
      }
      if (bitsPerSample === 24) {
        const b0 = view.getUint8(pos);
        const b1 = view.getUint8(pos + 1);
        const b2 = view.getInt8(pos + 2);
        return ((b2 << 16) | (b1 << 8) | b0) / 8388608;
      }
      throw new Error(`Unsupported WAV format (${audioFormat}, ${bitsPerSample}-bit).`);
    };

    const l = readSample(0);
    const r = numChannels > 1 ? readSample(1) : l;
    left[i] = l;
    right[i] = r;
  }

  return { sampleRate, channels: 2, length: numFrames, left, right };
}

/**
 * Resamples stereo PCM to targetSampleRate (default 48000 Hz) via linear interpolation.
 */
export function resamplePCM(buf: AudioBufferPCM, targetSampleRate = MASTER_SAMPLE_RATE): AudioBufferPCM {
  if (buf.sampleRate === targetSampleRate) return buf;
  const ratio = buf.sampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.round(buf.length / ratio));
  const left = new Float32Array(newLength);
  const right = new Float32Array(newLength);

  for (let i = 0; i < newLength; i++) {
    const srcPos = i * ratio;
    const i0 = Math.min(buf.length - 1, Math.floor(srcPos));
    const i1 = Math.min(buf.length - 1, i0 + 1);
    const frac = srcPos - i0;
    left[i] = buf.left[i0]! * (1 - frac) + buf.left[i1]! * frac;
    right[i] = buf.right[i0]! * (1 - frac) + buf.right[i1]! * frac;
  }

  return { sampleRate: targetSampleRate, channels: 2, length: newLength, left, right };
}

/**
 * Encodes stereo Float32 PCM into a standard 16-bit PCM WAV file buffer.
 */
export function encodeWavPCM16(buf: AudioBufferPCM): Uint8Array {
  const numChannels = 2;
  const bitsPerSample = 16;
  const byteRate = buf.sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = buf.length * blockAlign;
  const totalSize = 44 + dataSize;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, buf.sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < buf.length; i++) {
    const l = Math.max(-1, Math.min(1, buf.left[i]!));
    const r = Math.max(-1, Math.min(1, buf.right[i]!));
    view.setInt16(pos, Math.round(l * 32767), true);
    view.setInt16(pos + 2, Math.round(r * 32767), true);
    pos += 4;
  }

  return out;
}
