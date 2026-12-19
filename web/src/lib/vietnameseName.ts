/**
 * Vietnamese name convention used across the API DTOs:
 * - `lastName` is the family name (họ) - the FIRST token of a full name.
 * - `middleName` is the đệm - the tokens in between.
 * - `firstName` is the given name (tên) - the LAST token.
 *
 * This matches the contract examples (firstName: An, middleName: Văn,
 * lastName: Nguyễn) and Consumer's columns (first_name/middle_name/last_name).
 * Display order is always family name first: "Nguyễn Văn An".
 */
export interface VietnameseNameParts {
  firstName: string;
  middleName?: string;
  lastName: string;
}

export function splitVietnameseName(fullName: string): VietnameseNameParts {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) {
    const only = parts[0]!;
    return { firstName: only, lastName: only };
  }
  if (parts.length === 2) {
    return { lastName: parts[0]!, firstName: parts[1]! };
  }
  return {
    lastName: parts[0]!,
    middleName: parts.slice(1, -1).join(' '),
    firstName: parts[parts.length - 1]!,
  };
}

/** Join name parts in Vietnamese display order: họ, đệm, tên. */
export function joinVietnameseName(parts: {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
}): string {
  return [parts.lastName, parts.middleName, parts.firstName]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(' ');
}
