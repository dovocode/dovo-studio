import { defineStudioExtension } from '@dovo/studio-core'
export const agentsExtension = defineStudioExtension(
  { id: 'dovo.agents', name: 'Agents', version: '0.1.0' },
  [
    {
      id: 'resources',
      settingsFields: [
        'MCP servers',
        'Skills',
        'Agent loop hooks',
        'Project organization',
        'New organization',
        'Organization name',
        'Additional AGENTS.md instructions',
      ],
      settingsFieldRequirements: {
        'Project organization': 'Choose a project on an updated computer.',
        'Organization name': 'Choose a project with an organization or open the computer scope.',
        'Additional AGENTS.md instructions': 'Open an organization on the selected computer.',
      },
      navigationGroup: 'settings',
      settingsScope: 'inherited',
      title: 'MCP, skills & hooks',
      icon: 'agents',
      order: 2.3,
      settingsSection: 'agents',
      keywords:
        'mcp servers skills tools registry integrations hooks formatting checks organizations groups',
      load: () => import('./resources/view'),
    },
    {
      id: 'text-generation',
      settingsFields: [
        'Titles & dictation provider',
        'Model',
        'Reasoning level',
        'Title custom instructions',
        'Scope custom instructions',
        'Tune custom instructions',
        'Maestro custom instructions',
      ],
      settingsFieldRequirements: {
        'Title custom instructions':
          'Update this computer’s runtime to customize title instructions.',
        'Scope custom instructions': 'Enable experimental Scope or Tune/Maestro selection first.',
        'Tune custom instructions': 'Enable experimental Scope or Tune/Maestro selection first.',
        'Maestro custom instructions': 'Enable experimental Scope or Tune/Maestro selection first.',
      },
      navigationGroup: 'settings',
      settingsScope: 'computer',
      title: 'Titles & dictation',
      icon: 'agents',
      order: 2.2,
      settingsSection: 'agents',
      keywords:
        'text generation title dictation utility speech transcription models reasoning computer custom instructions prompts scope tune maestro',
      load: () => import('./text-generation-view'),
    },
    {
      id: 'agents',
      settingsFields: ['Default agent for new threads', 'Installations & sign-in'],
      navigationGroup: 'settings',
      settingsScope: 'inherited',
      title: 'Agents',
      icon: 'agents',
      order: 2,
      settingsSection: 'agents',
      keywords:
        'models defaults providers codex claude vibe opencode hermes copilot grok muse cursor acp permissions access titles dictation',
      load: () => import('./view'),
    },
  ],
)
