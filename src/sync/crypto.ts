import { Notice } from 'obsidian';
import type PcrmPlugin from '../main';
import { t } from '../i18n';
import { EncryptionPasswordModal } from '../ui/modals';
import { emptyEncryption } from '../ui/views/settings';
import type { EncryptionSettings } from '../ui/views/settings';

const MAGIC = 'PCRMENC1';
const IV_LEN = 12;
const SALT_LEN = 16;
/** Итерации PBKDF2 по умолчанию (рекомендация OWASP для SHA-256). */
export const DEFAULT_PBKDF2_ITERATIONS = 600000;
/** Минимальный размер конверта без полезной нагрузки — для отсечки по размеру. */
const MIN_HEADER_LEN = MAGIC.length + 6 + 24;
const VERIFIER_TEXT = 'pcrm-verify-v1';

function b64encode(u8: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + chunk)) as unknown as number[]);
  }
  return btoa(s);
}

function b64decode(b64: string): Uint8Array {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

function randomBytes(n: number): Uint8Array {
  const u8 = new Uint8Array(n);
  crypto.getRandomValues(u8);
  return u8;
}

function ascii(u8: Uint8Array): string {
  return String.fromCharCode.apply(null, Array.from(u8) as unknown as number[]);
}

/** Похоже ли содержимое на конверт шифрования. */
export function isEncryptedEnvelope(data: ArrayBuffer): boolean {
  if (data.byteLength < MIN_HEADER_LEN) return false;
  const head = new Uint8Array(data, 0, MAGIC.length);
  return ascii(head) === MAGIC;
}

interface Envelope {
  salt: string;
  iterations: number;
  payload: Uint8Array;
}

function parseEnvelope(u8: Uint8Array): Envelope {
  const text = new TextDecoder().decode(u8);
  const parts = text.split(':');
  if (parts.length !== 5 || parts[0] !== MAGIC) {
    throw new Error(t('Повреждённый конверт шифрования'));
  }
  const iterations = Number(parts[3]);
  if (!Number.isFinite(iterations) || iterations <= 0) {
    throw new Error(t('Повреждённый конверт шифрования'));
  }
  return { salt: parts[2], iterations, payload: b64decode(parts[4]) };
}

function ivPayload(iv: Uint8Array, ct: ArrayBuffer): Uint8Array {
  const payload = new Uint8Array(IV_LEN + ct.byteLength);
  payload.set(iv, 0);
  payload.set(new Uint8Array(ct), IV_LEN);
  return payload;
}

function envelopeBytes(e: EncryptionSettings, iv: Uint8Array, ct: ArrayBuffer): ArrayBuffer {
  const header = `${MAGIC}:${e.epoch}:${e.vSalt}:${e.iterations}:`;
  return new TextEncoder().encode(header + b64encode(ivPayload(iv, ct))).buffer as ArrayBuffer;
}

/** Шифрование на границе синхронизации. Локальные файлы остаются открытыми —
 *  шифруется только то, что уходит на сервер и приходит с него. Ключ выводится
 *  из пароля (PBKDF2-SHA256) и не хранится; конверт самодостаточен: любое
 *  устройство с паролем выводит ключ прямо из его соли. */
export class CryptoService {
  private plugin: PcrmPlugin;
  /** Выведенные ключи по соли конверта (у каждого поколения своя соль). */
  private keys = new Map<string, CryptoKey>();
  /** Пароль текущей сессии — только в памяти, нужен для конвертов других устройств. */
  private sessionPassword: string | null = null;

  constructor(plugin: PcrmPlugin) {
    this.plugin = plugin;
  }

  private enc(): EncryptionSettings | null {
    const e = this.plugin.settings.encryption;
    return e && e.enabled ? e : null;
  }

  /** Нужен ли ввод пароля перед обменом (ключ ещё не выведен). */
  needsPassword(): boolean {
    return !this.hasKey();
  }

  /** Ключ локального поколения уже выведен? */
  hasKey(): boolean {
    const e = this.enc();
    return e !== null && this.keys.has(e.vSalt);
  }

  /** Ключ ещё не подтверждён верификатором (первая привязка устройства). */
  needsValidation(): boolean {
    const e = this.enc();
    return e !== null && !e.verifier;
  }

  forgetKeys(): void {
    this.keys.clear();
    this.sessionPassword = null;
  }

  /** Минимальный размер конверта для открытого текста такой длины. */
  minEncryptedSize(plainSize: number): number {
    const payload = IV_LEN + 16 + plainSize; // IV + тег GCM + данные
    return MIN_HEADER_LEN + Math.ceil(payload / 3) * 4;
  }

  // ---------- Пароль и ключи ----------

  private async deriveKey(salt: string, iterations: number, password: string): Promise<CryptoKey> {
    const material = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password) as BufferSource,
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64decode(salt) as BufferSource, iterations, hash: 'SHA-256' },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  }

  private async keyFor(salt: string, iterations: number): Promise<CryptoKey> {
    const cached = this.keys.get(salt);
    if (cached) return cached;
    if (this.sessionPassword === null) {
      throw new Error(t('Нет пароля шифрования: повторите обмен'));
    }
    const key = await this.deriveKey(salt, iterations, this.sessionPassword);
    if (this.keys.size > 8) this.keys.clear();
    this.keys.set(salt, key);
    return key;
  }

  private askPassword(opts: { title?: string; confirm?: boolean } = {}): Promise<string | null> {
    return new Promise((resolve) => {
      new EncryptionPasswordModal(this.plugin.app, (pw) => resolve(pw), opts).open();
    });
  }

  /** Просит пароль перед обменом. false — отменили или пароль не подошёл. */
  async ensureKeyForSync(): Promise<boolean> {
    const e = this.enc();
    if (!e) return true;
    if (this.keys.has(e.vSalt)) return true;
    if (e.verifier) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const pw = await this.askPassword();
        if (pw === null) return false;
        this.sessionPassword = pw;
        if (await this.verifierMatches(e)) return true;
        new Notice(t('Неверный пароль шифрования'));
        this.sessionPassword = null;
        this.keys.delete(e.vSalt);
      }
      new Notice(
        t('Пароль не подошёл. Если пароль меняли на другом устройстве — задайте его в настройках шифрования'),
      );
      return false;
    }
    const pw = await this.askPassword();
    if (pw === null) return false;
    this.sessionPassword = pw;
    return true; // подтверждение — расшифровкой файла с сервера (validateKey)
  }

  private async verifierMatches(e: EncryptionSettings): Promise<boolean> {
    if (!e.verifier) return false;
    try {
      const u8 = b64decode(e.verifier);
      const key = await this.keyFor(e.vSalt, e.iterations);
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: u8.subarray(0, IV_LEN) as BufferSource },
        key,
        u8.subarray(IV_LEN) as BufferSource,
      );
      return new TextDecoder().decode(plain) === VERIFIER_TEXT;
    } catch {
      return false;
    }
  }

  private async persistVerifier(): Promise<void> {
    const e = this.enc();
    const pw = this.sessionPassword;
    if (!e || !pw) return;
    const key = await this.keyFor(e.vSalt, e.iterations);
    const iv = randomBytes(IV_LEN);
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      new TextEncoder().encode(VERIFIER_TEXT) as BufferSource,
    );
    e.verifier = b64encode(ivPayload(iv, ct));
  }

  // ---------- Границы обмена ----------

  /** Готовит содержимое к выгрузке. Локальный файл, случайно оказавшийся
   *  конвертом, перед шифрованием расшифровывается — двойного шифрования нет. */
  async encodeForUpload(data: ArrayBuffer): Promise<ArrayBuffer> {
    const e = this.enc();
    if (!e) return data;
    const u8 = new Uint8Array(data);
    if (isEncryptedEnvelope(data)) {
      const plain = await this.decryptEnvelope(u8);
      return this.encryptBytes(new Uint8Array(plain), e);
    }
    return this.encryptBytes(u8, e);
  }

  /** Расшифровывает полученное с сервера, если это конверт. */
  async decodeFetched(data: ArrayBuffer): Promise<ArrayBuffer> {
    if (!isEncryptedEnvelope(data)) return data;
    if (!this.enc()) {
      throw new Error(t('Файл на сервере зашифрован: включите шифрование и введите пароль'));
    }
    return this.decryptEnvelope(new Uint8Array(data));
  }

  /** Проверка пароля по файлу с сервера; при успехе запоминает верификатор. */
  async validateKey(data: ArrayBuffer): Promise<boolean> {
    if (!isEncryptedEnvelope(data)) {
      await this.persistVerifier();
      return true;
    }
    try {
      await this.decryptEnvelope(new Uint8Array(data));
    } catch {
      return false;
    }
    await this.persistVerifier();
    return true;
  }

  private async encryptBytes(data: Uint8Array, e: EncryptionSettings): Promise<ArrayBuffer> {
    const key = await this.keyFor(e.vSalt, e.iterations);
    const iv = randomBytes(IV_LEN);
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      data as BufferSource,
    );
    return envelopeBytes(e, iv, ct);
  }

  private async decryptEnvelope(u8: Uint8Array): Promise<ArrayBuffer> {
    const env = parseEnvelope(u8);
    const key = await this.keyFor(env.salt, env.iterations);
    try {
      return await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: env.payload.subarray(0, IV_LEN) as BufferSource },
        key,
        env.payload.subarray(IV_LEN) as BufferSource,
      );
    } catch {
      throw new Error(t('Не удалось расшифровать: неверный пароль шифрования'));
    }
  }

  // ---------- Установка и смена ----------

  /** Включает шифрование: следующий обмен перезальёт всё зашифрованным. */
  async enable(password: string): Promise<void> {
    const s = this.plugin.settings;
    if (!s.encryption) s.encryption = emptyEncryption();
    const e = s.encryption;
    e.iterations = e.iterations > 0 ? e.iterations : DEFAULT_PBKDF2_ITERATIONS;
    if (!e.vSalt) e.vSalt = b64encode(randomBytes(SALT_LEN));
    e.enabled = true;
    e.epoch = (e.epoch || 0) + 1;
    this.sessionPassword = password;
    await this.keyFor(e.vSalt, e.iterations);
    await this.persistVerifier();
    e.pending = 'encrypt';
    await this.plugin.saveAll();
  }

  /** Смена пароля: новый ключ и полная перезаливка при следующем обмене. */
  async changePassword(password: string): Promise<void> {
    const e = this.plugin.settings.encryption;
    if (!e || !e.enabled) return;
    e.epoch = (e.epoch || 0) + 1;
    this.sessionPassword = password;
    this.keys.clear();
    await this.keyFor(e.vSalt, e.iterations);
    await this.persistVerifier();
    e.pending = 'encrypt';
    await this.plugin.saveAll();
  }

  /** Выключает шифрование: следующий обмен перезальёт всё открытым текстом. */
  async disable(): Promise<void> {
    const e = this.plugin.settings.encryption;
    if (!e) return;
    e.enabled = false;
    e.verifier = null;
    e.pending = 'plain';
    this.forgetKeys();
    await this.plugin.saveAll();
  }
}
