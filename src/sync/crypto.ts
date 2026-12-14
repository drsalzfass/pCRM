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
/** Запись выведенных ключей в профиле Obsidian (localStorage). Хранится уже
 *  выведенный ключ AES — сам пароль нигде не сохраняется. Профиль Obsidian не
 *  синхронизируется и в хранилище заметок не попадает. */
const KEY_STORE = 'pcrm-enc-keys-v1';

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

function readKeyStore(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(KEY_STORE);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') return parsed as Record<string, string>;
  } catch {
    // повреждённая запись — начинаем с пустого хранилища
  }
  return {};
}

function writeKeyStore(map: Record<string, string>): void {
  try {
    if (Object.keys(map).length === 0) window.localStorage.removeItem(KEY_STORE);
    else window.localStorage.setItem(KEY_STORE, JSON.stringify(map));
  } catch {
    // приватный режим или недоступный localStorage — просто не сохраняем
  }
}

/** Шифрование на границе синхронизации. Локальные файлы остаются открытыми —
 *  шифруется только то, что уходит на сервер и приходит с него. Ключ выводится
 *  из пароля (PBKDF2-SHA256); конверт самодостаточен: любое устройство с
 *  паролем выводит ключ прямо из его соли. По желанию выведенный ключ
 *  запоминается в профиле Obsidian, чтобы не спрашивать пароль повторно. */
export class CryptoService {
  private plugin: PcrmPlugin;
  /** Выведенные ключи по соли конверта (у каждого поколения своя соль). */
  private keys = new Map<string, CryptoKey>();
  /** Пароль текущей сессии — только в памяти, нужен для конвертов других устройств. */
  private sessionPassword: string | null = null;
  /** Общий запрос пароля: несколько файлов ждут один модал, а не двадцать. */
  private pwPrompt: Promise<boolean> | null = null;

  constructor(plugin: PcrmPlugin) {
    this.plugin = plugin;
  }

  private enc(): EncryptionSettings | null {
    const e = this.plugin.settings.encryption;
    return e && e.enabled ? e : null;
  }

  /** Запоминание ключа включено? По умолчанию — да (не спрашивать повторно). */
  private persistEnabled(): boolean {
    const e = this.plugin.settings.encryption;
    return !e || e.rememberKey !== false;
  }

  /** Нужен ли ввод пароля перед обменом: ключа нет ни в памяти, ни в профиле. */
  async needsPassword(): Promise<boolean> {
    const e = this.enc();
    if (!e) return false;
    if (this.keys.has(e.vSalt)) return false;
    return !(await this.restoreStoredKey(e.vSalt));
  }

  /** Ключ локального поколения уже выведен? */
  hasKey(): boolean {
    const e = this.enc();
    if (!e) return false;
    if (this.keys.has(e.vSalt)) return true;
    return this.persistEnabled() && Boolean(readKeyStore()[e.vSalt]);
  }

  /** Ключ ещё не подтверждён верификатором (первая привязка устройства). */
  needsValidation(): boolean {
    const e = this.enc();
    return e !== null && !e.verifier;
  }

  /** Чистит только память: ключи сессии и пароль. */
  forgetKeys(): void {
    this.keys.clear();
    this.sessionPassword = null;
  }

  /** Удаляет сохранённые ключи из профиля и памяти: следующий обмен запросит пароль. */
  forgetStoredKeys(): void {
    try {
      window.localStorage.removeItem(KEY_STORE);
    } catch {
      // нет доступа к профилю — чистим хотя бы память
    }
    this.forgetKeys();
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
      true, // экспортируемый: сохраняем выведенный ключ в профиле, если включено запоминание
      ['encrypt', 'decrypt'],
    );
  }

  private cacheKey(salt: string, key: CryptoKey): void {
    if (this.keys.size > 8) this.keys.clear();
    this.keys.set(salt, key);
  }

  private dropStoredKey(salt: string): void {
    const map = readKeyStore();
    if (salt in map) {
      delete map[salt];
      writeKeyStore(map);
    }
  }

  /** Поднимает выведенный ключ из профиля. Собственный ключ подтверждается
   *  верификатором: устаревший (пароль сменили на другом устройстве) отбрасывается. */
  private async restoreStoredKey(salt: string): Promise<boolean> {
    if (!this.persistEnabled()) return false;
    const b64 = readKeyStore()[salt];
    if (!b64) return false;
    try {
      const key = await crypto.subtle.importKey('raw', b64decode(b64) as BufferSource, 'AES-GCM', false, [
        'encrypt',
        'decrypt',
      ]);
      const e = this.plugin.settings.encryption;
      if (e && salt === e.vSalt && e.verifier) {
        const ok = await this.verifyWith(e, key);
        if (!ok) {
          this.dropStoredKey(salt);
          return false;
        }
      }
      this.cacheKey(salt, key);
      return true;
    } catch {
      this.dropStoredKey(salt);
      return false;
    }
  }

  /** Сохраняет выведенный (и подтверждённый) ключ в профиле. */
  private async rememberKey(salt: string): Promise<void> {
    if (!this.persistEnabled()) return;
    const key = this.keys.get(salt);
    if (!key) return;
    try {
      const raw = await crypto.subtle.exportKey('raw', key);
      const b64 = b64encode(new Uint8Array(raw));
      const map = readKeyStore();
      if (map[salt] === b64) return;
      map[salt] = b64;
      writeKeyStore(map);
    } catch {
      // ключ не экспортируется — не сохраняем
    }
  }

  private async keyFor(salt: string, iterations: number): Promise<CryptoKey> {
    const cached = this.keys.get(salt);
    if (cached) return cached;
    if (await this.restoreStoredKey(salt)) return this.keys.get(salt) as CryptoKey;
    if (this.sessionPassword === null) {
      throw new Error(t('Нет пароля шифрования: повторите обмен'));
    }
    const key = await this.deriveKey(salt, iterations, this.sessionPassword);
    this.cacheKey(salt, key);
    return key;
  }

  private askPassword(opts: { title?: string; confirm?: boolean } = {}): Promise<string | null> {
    return new Promise((resolve) => {
      new EncryptionPasswordModal(this.plugin.app, (pw) => resolve(pw), opts).open();
    });
  }

  /** Один общий запрос пароля: параллельные файлы ждут один и тот же модал. */
  private ensurePasswordOnce(): Promise<boolean> {
    if (!this.pwPrompt) {
      const p = (async (): Promise<boolean> => {
        const pw = await this.askPassword();
        if (pw === null) return false;
        this.sessionPassword = pw;
        return true;
      })();
      this.pwPrompt = p;
      void p.finally(() => {
        this.pwPrompt = null;
      });
    }
    return this.pwPrompt;
  }

  /** Просит пароль перед обменом. false — отменили или пароль не подошёл. */
  async ensureKeyForSync(): Promise<boolean> {
    const e = this.enc();
    if (!e) return true;
    if (await this.restoreStoredKey(e.vSalt)) return true;
    if (this.keys.has(e.vSalt)) return true;
    if (e.verifier) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const pw = await this.askPassword();
        if (pw === null) return false;
        this.sessionPassword = pw;
        if (await this.verifierMatches(e)) {
          await this.rememberKey(e.vSalt);
          return true;
        }
        new Notice(t('Неверный пароль шифрования'));
        this.sessionPassword = null;
        this.keys.delete(e.vSalt);
      }
      // два неудачных ввода — сохранённый ключ больше не считается доверенным
      this.forgetStoredKeys();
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

  private async verifyWith(e: EncryptionSettings, key: CryptoKey): Promise<boolean> {
    if (!e.verifier) return false;
    try {
      const u8 = b64decode(e.verifier);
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

  private async verifierMatches(e: EncryptionSettings): Promise<boolean> {
    const key = await this.keyFor(e.vSalt, e.iterations);
    return this.verifyWith(e, key);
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
      await this.rememberOwnKey();
      return true;
    }
    try {
      await this.decryptEnvelope(new Uint8Array(data));
    } catch {
      return false;
    }
    await this.persistVerifier();
    await this.rememberOwnKey();
    return true;
  }

  private ownSalt(): string {
    const e = this.enc();
    return e ? e.vSalt : '';
  }

  private async rememberOwnKey(): Promise<void> {
    await this.rememberKey(this.ownSalt());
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
    if (!this.keys.has(env.salt)) await this.restoreStoredKey(env.salt);
    let key = this.keys.get(env.salt) ?? null;
    if (!key && this.sessionPassword !== null) {
      key = await this.deriveKey(env.salt, env.iterations, this.sessionPassword);
      this.cacheKey(env.salt, key);
    }
    if (!key) {
      // конверт другого поколения (или пароль ещё не введён): один запрос на все файлы
      if (!(await this.ensurePasswordOnce())) {
        throw new Error(t('Нет пароля шифрования: повторите обмен'));
      }
      key = await this.deriveKey(env.salt, env.iterations, this.sessionPassword as string);
      this.cacheKey(env.salt, key);
    }
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: env.payload.subarray(0, IV_LEN) as BufferSource },
        key,
        env.payload.subarray(IV_LEN) as BufferSource,
      );
      await this.rememberKey(env.salt);
      return plain;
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
    await this.rememberKey(e.vSalt);
    await this.plugin.saveAll();
  }

  /** Смена пароля: новый ключ и полная перезаливка при следующем обмене. */
  async changePassword(password: string): Promise<void> {
    const e = this.plugin.settings.encryption;
    if (!e || !e.enabled) return;
    e.epoch = (e.epoch || 0) + 1;
    this.sessionPassword = password;
    this.keys.clear();
    // старые сохранённые ключи больше не подходят — очищаем профиль целиком
    try {
      window.localStorage.removeItem(KEY_STORE);
    } catch {
      // нет доступа — не критично
    }
    await this.keyFor(e.vSalt, e.iterations);
    await this.persistVerifier();
    e.pending = 'encrypt';
    await this.rememberKey(e.vSalt);
    await this.plugin.saveAll();
  }

  /** Выключает шифрование: следующий обмен перезальёт всё открытым текстом. */
  async disable(): Promise<void> {
    const e = this.plugin.settings.encryption;
    if (!e) return;
    e.enabled = false;
    e.verifier = null;
    e.pending = 'plain';
    this.forgetStoredKeys();
    await this.plugin.saveAll();
  }
}
