'use client';

import { useRef } from 'react';

interface OtpInputProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}

export function OtpInput({ value, onChange, disabled }: OtpInputProps) {
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '');

  const setDigitAt = (index: number, char: string) => {
    const clean = char.replace(/[^0-9]/g, '');
    if (!clean) {
      const next = [...digits];
      next[index] = '';
      onChange(next.join(''));
      return;
    }

    // Jika user menempelkan (paste) beberapa digit sekaligus
    if (clean.length > 1) {
      const merged = (value.slice(0, index) + clean).slice(0, 6);
      onChange(merged);
      const focusIdx = Math.min(5, merged.length);
      inputsRef.current[focusIdx]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = clean[0];
    onChange(next.join(''));
    if (index < 5) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  return (
    <div className="otp-grid" role="group" aria-label="Masukkan 6 digit kode OTP">
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            inputsRef.current[idx] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          disabled={disabled}
          aria-label={`Digit OTP ke-${idx + 1}`}
          className={`otp-box ${digit ? 'otp-box-filled' : ''}`}
          value={digit}
          onChange={(e) => setDigitAt(idx, e.target.value)}
          onPaste={(e) => {
            e.preventDefault();
            const pasted = e.clipboardData.getData('text').replace(/[^0-9]/g, '');
            if (pasted) {
              const clipped = pasted.slice(0, 6);
              onChange(clipped);
              inputsRef.current[Math.min(5, clipped.length)]?.focus();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !digit && idx > 0) {
              const next = [...digits];
              next[idx - 1] = '';
              onChange(next.join(''));
              inputsRef.current[idx - 1]?.focus();
            } else if (e.key === 'ArrowLeft' && idx > 0) {
              inputsRef.current[idx - 1]?.focus();
            } else if (e.key === 'ArrowRight' && idx < 5) {
              inputsRef.current[idx + 1]?.focus();
            }
          }}
        />
      ))}
    </div>
  );
}
