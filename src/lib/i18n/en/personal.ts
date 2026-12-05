export const personal = {
  workspace: 'Personal workspace',
  emptyCanvas: 'Create a canvas to start designing. Your work is saved on this computer.',
  localDescription: 'Your canvases and preferences are stored on this computer.',
  reopenWorkspace: 'Reopen the personal workspace',
  agent: 'External Agent',
  connectionSettings: 'Connection settings',
  connectTitle: 'Connect an external Agent',
  connectDescription:
    'Create a key in Settings and add this MCP server to Codex or another compatible client. Open the canvas in Doop and give its URL to your Agent.',
  keysDescription: 'Create a separate key for each MCP client. Manage its model account in the client.',
  downloadHandoffCli: 'Download handoff CLI',
  codexConfig: 'Add this to your Codex configuration and set DOOP_MCP_TOKEN to the key when launching Codex.',
  recentWork: 'Agent activity',
  noWork: 'Edits made through MCP will appear here.',
  working: '{name} is editing',
  workingOn: '{name} is editing {frame}',
  saved: 'Saved an edit',
  finished: 'Finished editing',
  failed: 'Edit failed',
  stopped: 'Edit stopped',
  disconnected: 'Client disconnected',
  recoveryNotice: 'Older records with unconfirmed ownership were kept in the data folder.',
  helpCanvas:
    'Create a canvas to begin. Drag files onto it to import local media. Use the panel at the bottom left for Agent activity, comments, edit history and memory.',
  helpRecovery:
    'Keep a copy of the original data folder before recovering an older workspace. If it contains several accounts, the desktop launch instructions explain how to recover one known owner from a fresh copy.',
} as const
