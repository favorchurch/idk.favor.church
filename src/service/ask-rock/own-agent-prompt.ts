/**
 * The prompt a staff member copies into their own agent (ADR 0014).
 *
 * It is text for someone else's model, so it names only things that exist:
 * the approved Rock MCP endpoint and the one tool every caller is given,
 * `rock_usage`. It does not name a request tool, because rock-mcp has none
 * yet, and a prompt that names a tool the client lacks sends the agent down a
 * failing path. When the tools exist they are discovered through that guide,
 * and this text does not need to change.
 *
 * The Ask Rock page in an internal Rock repository carries the same text. The fingerprint
 * below is recorded in both repositories, so a change to one copy without the
 * other fails a test on each side.
 */
export const ROCK_MCP_URL = 'https://rock-mcp.favor.church/mcp';
export const AI_GUIDELINES_URL = 'https://ai-usage.favor.church';

export const OWN_AGENT_PROMPT = [
  "Help me prepare a request for Favor's Tech team.",
  '',
  `1. Connect to Favor's Rock MCP at ${ROCK_MCP_URL}. If it is not connected yet, add it as a remote MCP server (connector) in this app's settings using that address, or tell me exactly where to add it. Do not use any other address.`,
  '2. Sign in when Rock MCP asks. I sign in as myself with my Favor account. Never ask me for a password, key, or token in chat.',
  '3. Call rock_usage and read the guide. Check that Rock MCP offers Request Intelligence request tools (request types, templates, draft check, and handoff for confirmation), and use them to check that Request Intelligence and my Basecamp connection are ready. Also check that this app has a Basecamp connector signed in as me. If it does not, tell me where to add it in this app\'s settings.',
  '4. If Rock MCP is not connected, I am not signed in, those request tools are not listed, or Basecamp is not ready: stop. Tell me plainly what is missing and how to fix it. Do not prepare, format, or file the request another way.',
  '5. If everything is ready, use only those request tools. Ask me only for what the template needs and I have not said. Never invent a fact, an approval, a recipient, or a date. Show me the complete request as it will be filed.',
  '6. Do not file anything before I confirm. Hand the draft to me to confirm in Rock, signed in as me. Once Rock shows it as confirmed, file exactly that content with my Basecamp connector and show me the link. If the request changes after I confirm, I confirm again.',
  '',
  `Follow Favor's AI guidelines: ${AI_GUIDELINES_URL}`,
].join('\n');
