/**
 * What a person pastes to connect an agent: JSON for any MCP client and the
 * Claude Code command. Without a token both carry a placeholder.
 */
export function mcpSetup(origin: string, token: string | null): { config: string; command: string } {
  const url = `${origin}/mcp`;
  const authorization = `Bearer ${token ?? "sk_…"}`;
  return {
    config: JSON.stringify({ mcpServers: { sistemele: { type: "http", url, headers: { Authorization: authorization } } } }, null, 2),
    command: `claude mcp add --transport http sistemele ${url} --header "Authorization: ${authorization}"`,
  };
}
