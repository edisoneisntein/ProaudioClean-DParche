/**
 * High-precision Radix-2 Cooley-Tukey FFT & IFFT implementation in Float64
 * Designed for STFT spectral analysis, adaptive noise subtraction, and spectrogram computation.
 */

export class Radix2FFT {
  public readonly size: number;
  private readonly cosTable: Float64Array;
  private readonly sinTable: Float64Array;
  private readonly bitRev: Uint32Array;

  constructor(size: number) {
    if ((size & (size - 1)) !== 0 || size < 2) {
      throw new Error(`FFT size must be a power of 2, received ${size}`);
    }
    this.size = size;
    const half = size >> 1;
    this.cosTable = new Float64Array(half);
    this.sinTable = new Float64Array(half);

    for (let i = 0; i < half; i++) {
      const angle = (-2 * Math.PI * i) / size;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }

    this.bitRev = new Uint32Array(size);
    const bits = Math.round(Math.log2(size));
    for (let i = 0; i < size; i++) {
      let reversed = 0;
      let x = i;
      for (let b = 0; b < bits; b++) {
        reversed = (reversed << 1) | (x & 1);
        x >>= 1;
      }
      this.bitRev[i] = reversed;
    }
  }

  /** In-place forward complex FFT */
  public forward(real: Float64Array, imag: Float64Array): void {
    const n = this.size;
    const bitRev = this.bitRev;

    for (let i = 0; i < n; i++) {
      const j = bitRev[i];
      if (j > i) {
        const tr = real[i];
        real[i] = real[j];
        real[j] = tr;
        const ti = imag[i];
        imag[i] = imag[j];
        imag[j] = ti;
      }
    }

    const cosTable = this.cosTable;
    const sinTable = this.sinTable;

    for (let len = 2; len <= n; len <<= 1) {
      const halfLen = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        let tableIdx = 0;
        for (let j = 0; j < halfLen; j++) {
          const wr = cosTable[tableIdx];
          const wi = sinTable[tableIdx];
          const uIdx = i + j;
          const vIdx = uIdx + halfLen;

          const vr = real[vIdx] * wr - imag[vIdx] * wi;
          const vi = real[vIdx] * wi + imag[vIdx] * wr;

          real[vIdx] = real[uIdx] - vr;
          imag[vIdx] = imag[uIdx] - vi;
          real[uIdx] += vr;
          imag[uIdx] += vi;

          tableIdx += step;
        }
      }
    }
  }

  /** In-place inverse complex FFT */
  public inverse(real: Float64Array, imag: Float64Array): void {
    const n = this.size;
    for (let i = 0; i < n; i++) {
      imag[i] = -imag[i];
    }
    this.forward(real, imag);
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      real[i] *= invN;
      imag[i] = -imag[i] * invN;
    }
  }
}

/** Periodic Hann window satisfying 75% overlap-add COLA condition */
export function createHannWindow(size: number): Float64Array {
  const w = new Float64Array(size);
  const factor = (2 * Math.PI) / size;
  for (let i = 0; i < size; i++) {
    w[i] = 0.5 * (1 - Math.cos(factor * i));
  }
  return w;
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearToDb(val: number, floorDb = -120): number {
  if (val <= 1e-12) return floorDb;
  return Math.max(floorDb, 20 * Math.log10(val));
}
