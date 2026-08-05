export function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

export function stringify(value: unknown, space = 2): string {
  return JSON.stringify(value, jsonReplacer, space);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
