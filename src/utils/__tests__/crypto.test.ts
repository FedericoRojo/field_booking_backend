import { encrypt, decrypt } from '../crypto';

describe('crypto utils', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...ORIGINAL_ENV };
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('should successfully encrypt and decrypt a string', () => {
    // 32 bytes = 64 hex characters
    process.env.ENCRYPTION_KEY = '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';
    
    const plaintext = 'This is a secret message!';
    const encrypted = encrypt(plaintext);
    
    // Verificamos que el texto esté encriptado y no sea igual al original
    expect(encrypted).not.toBe(plaintext);
    
    // Verificamos que tenga el formato iv:authTag:ciphertext
    const parts = encrypted.split(':');
    expect(parts).toHaveLength(3);
    
    // Verificamos la desencriptación
    const decrypted = decrypt(encrypted);
    expect(decrypted).toBe(plaintext);
  });

  it('should throw an error if ENCRYPTION_KEY is not defined', () => {
    delete process.env.ENCRYPTION_KEY;
    
    expect(() => encrypt('test')).toThrow('ENCRYPTION_KEY is not defined in environment variables');
    expect(() => decrypt('test:test:test')).toThrow('ENCRYPTION_KEY is not defined in environment variables');
  });

  it('should throw an error if ENCRYPTION_KEY is not exactly 32 bytes', () => {
    process.env.ENCRYPTION_KEY = '123'; // muy corto (no son 64 caracteres hex)
    
    expect(() => encrypt('test')).toThrow('ENCRYPTION_KEY must be exactly 32 bytes (64 hex characters)');
  });
});
