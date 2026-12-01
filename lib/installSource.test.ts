import { describe, expect, it } from 'vitest';
import {
  currentInstallSource,
  type InstallSource,
  installSourceOfResolved,
  mayReplaceInstall,
  personInstallColumns,
} from './installSource';

const AUTOMATED: InstallSource[] = ['readme', 'llm', 'heuristic'];

describe('mayReplaceInstall', () => {
  it('lets every writer fill a legacy (null) install', () => {
    for (const w of [...AUTOMATED, 'registry', 'owner', 'admin'] as const) {
      expect(mayReplaceInstall({ installSource: null }, w)).toBe(true);
    }
  });

  it('keeps the automated passes off a registry, owner or admin install', () => {
    for (const current of ['registry', 'owner', 'admin']) {
      for (const w of AUTOMATED) {
        expect(mayReplaceInstall({ installSource: current }, w)).toBe(false);
      }
    }
  });

  it('ranks admin over owner over registry', () => {
    expect(mayReplaceInstall({ installSource: 'registry' }, 'owner')).toBe(
      true,
    );
    expect(mayReplaceInstall({ installSource: 'owner' }, 'registry')).toBe(
      false,
    );
    expect(mayReplaceInstall({ installSource: 'owner' }, 'admin')).toBe(true);
    expect(mayReplaceInstall({ installSource: 'admin' }, 'owner')).toBe(false);
  });

  it('lets a writer replace its own kind (a registry refresh, a new README pick)', () => {
    expect(mayReplaceInstall({ installSource: 'registry' }, 'registry')).toBe(
      true,
    );
    expect(mayReplaceInstall({ installSource: 'llm' }, 'readme')).toBe(true);
    expect(mayReplaceInstall({ installSource: 'readme' }, 'llm')).toBe(true);
  });

  it("protects the install that goes with an owner's or admin's setup steps", () => {
    expect(mayReplaceInstall({ setupSource: 'owner' }, 'llm')).toBe(false);
    expect(mayReplaceInstall({ setupSource: 'admin' }, 'registry')).toBe(false);
    expect(mayReplaceInstall({ setupSource: 'extracted' }, 'llm')).toBe(true);
    expect(mayReplaceInstall({ setupSource: null }, 'llm')).toBe(true);
  });

  it('treats an unknown stored value as legacy', () => {
    expect(mayReplaceInstall({ installSource: 'smithery' }, 'llm')).toBe(true);
  });
});

describe('currentInstallSource', () => {
  it('takes the stronger of install_source and the setup steps author', () => {
    expect(
      currentInstallSource({ installSource: 'registry', setupSource: 'owner' }),
    ).toBe('owner');
    expect(
      currentInstallSource({ installSource: 'admin', setupSource: 'owner' }),
    ).toBe('admin');
    expect(
      currentInstallSource({ installSource: 'llm', setupSource: 'extracted' }),
    ).toBe('llm');
    expect(currentInstallSource({})).toBeNull();
  });
});

describe('installSourceOfResolved', () => {
  it('names text parses readme and everything else a heuristic', () => {
    expect(installSourceOfResolved('description')).toBe('readme');
    expect(installSourceOfResolved('endpoint')).toBe('heuristic');
    expect(installSourceOfResolved('heuristic')).toBe('heuristic');
  });
});

describe('personInstallColumns', () => {
  it("states a person's command as fact, with who wrote it", () => {
    expect(
      personInstallColumns('npx', ['-y', 'brain-scanner', 'mcp'], 'admin'),
    ).toEqual({
      installKind: 'stdio',
      installCommand: 'npx',
      installArgs: '["-y","brain-scanner","mcp"]',
      installPackage: 'brain-scanner',
      installConfidence: 'high',
      installSource: 'admin',
    });
  });

  it('is null when the command names no package', () => {
    expect(personInstallColumns('npx', ['-y'], 'owner')).toBeNull();
    expect(personInstallColumns('', ['brain-scanner'], 'owner')).toBeNull();
  });
});
