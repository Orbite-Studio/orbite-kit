import { describe, expect, it } from 'vitest';
import { comparerVersions, partiesVersion, plusAncienne, urlVersionnee } from '../src/version';

describe('version', () => {
  it('compare', () => {
    expect(comparerVersions('1.10.0', '1.9.3')).toBe(1);
    expect(comparerVersions('1.2', '1.2.0')).toBe(0);
    expect(comparerVersions('v1.2.0-beta', '1.2.1')).toBe(-1);
    expect(comparerVersions('', '0')).toBe(0);
    expect(plusAncienne('1.0.9', '1.1.0')).toBe(true);
    expect(partiesVersion('2.x.3')).toEqual([2, 0, 3]);
  });
  it('urlVersionnee', () => {
    expect(urlVersionnee('/sprites/roue.png', 'ab12')).toBe('/sprites/roue.png?v=ab12');
    expect(urlVersionnee('/a.png?x=1#h', '1.0')).toBe('/a.png?x=1&v=1.0#h');
    expect(urlVersionnee('/a.png', '')).toBe('/a.png');
    expect(urlVersionnee('/a.png', 'a b', 'r')).toBe('/a.png?r=a%20b');
  });
});
