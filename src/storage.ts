import SQLite from 'expo-sqlite/kv-store';

export const get = (key: string) => SQLite.getItem(key);
export const set = (key: string, value: string) => SQLite.setItem(key, value);
