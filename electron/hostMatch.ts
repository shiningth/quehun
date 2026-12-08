const MAJSOUL_DOMAIN_SUFFIXES = [
  'maj-soul.com',
  'maj-soul.net',
  'mahjongsoul.com',
  'yo-star.com',
  'catfoodstudio.com',
  'catmjstudio.com',
] as const;

export function parseConnectTarget(target: string): { host: string; port: number } {
  const trimmed = target.trim();
  if (trimmed.startsWith('[')) {
    const closeBracket = trimmed.indexOf(']');
    if (closeBracket !== -1) {
      const host = trimmed.slice(1, closeBracket);
      const rest = trimmed.slice(closeBracket + 1);
      const port = rest.startsWith(':') ? Number(rest.slice(1)) || 443 : 443;
      return { host, port };
    }
  }
  const lastColon = trimmed.lastIndexOf(':');
  const host = lastColon > 0 ? trimmed.slice(0, lastColon) : trimmed;
  const port = lastColon > 0 ? Number(trimmed.slice(lastColon + 1)) || 443 : 443;
  return { host, port };
}

export function isMajsoulHost(host: string): boolean {
  const parsedHost = parseConnectTarget(host).host.toLowerCase().replace(/\.+$/, '');
  if (!parsedHost) return false;
  return MAJSOUL_DOMAIN_SUFFIXES.some(
    (suffix) => parsedHost === suffix || parsedHost.endsWith(`.${suffix}`)
  );
}
