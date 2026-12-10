const DOMAIN_SEPARATOR = ",";
const LOCAL_DOMAIN_DELIMITER = "@";

const parseAllowedDomains = (allowedDomains: string | undefined): readonly string[] =>
  (allowedDomains ?? "")
    .split(DOMAIN_SEPARATOR)
    .map((domain) => domain.trim().toLowerCase().replace(/^@/, ""))
    .filter((domain) => domain.length > 0);

/** メールアドレスの @ より後ろ (最後の @ で切る)。@ が無ければ null。 */
export const emailDomainOf = (email: string): string | null => {
  const at = email.lastIndexOf(LOCAL_DOMAIN_DELIMITER);
  return at === -1 ? null : email.slice(at + 1).toLowerCase();
};

/**
 * 許可ドメインの一覧 (カンマ区切り) に、メールのドメインが完全一致するか。
 * 一覧が未設定・空なら制限なし。サブドメインや接尾辞の一致は許可しない。
 */
export const isEmailAllowed = (email: string, allowedDomains: string | undefined): boolean => {
  const domains = parseAllowedDomains(allowedDomains);
  if (domains.length === 0) return true;
  const domain = emailDomainOf(email);
  return domain !== null && domains.includes(domain);
};
