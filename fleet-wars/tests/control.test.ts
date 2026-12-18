import { describe, expect, it } from 'vitest';
import { MAP_DATA } from '../src/data/load';
import { claimant, holdingsOf } from '../src/sim/control';

const share = MAP_DATA.control.claimShare;

describe('front claims', () => {
  it('the claim share is 65%', () => {
    expect(share).toBe(0.65);
  });

  it('owning 65% or more of a front claims it for that owner', () => {
    expect(claimant({ rajian: 13 }, 20, share)).toBe('rajian');
    expect(claimant({ helian: 20 }, 20, share)).toBe('helian');
    expect(claimant({ helian: 7, rajian: 3 }, 10, share)).toBe('helian');
  });

  it('just under 65% does not claim, even as the largest holder', () => {
    expect(claimant({ rajian: 12, helian: 4 }, 20, share)).toBeNull();
    expect(claimant({ astrovalent: 6, rajian: 4 }, 10, share)).toBeNull();
  });

  it('Astrovalents claim by the same rule', () => {
    expect(claimant({ astrovalent: 7 }, 10, share)).toBe('astrovalent');
  });

  it('an empty front is claimed by no one', () => {
    expect(claimant({}, 0, share)).toBeNull();
  });

  it("a front's holdings are its habitable worlds plus station sites", () => {
    expect(holdingsOf({ worlds: 4, stationSlots: 3 })).toBe(7);
  });
});
