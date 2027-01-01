import type { Simulation } from '@workspace/api-client-react';

export function validDashboardPath(path: string) {
  if (!path.startsWith('/') || path.startsWith('//') || path.length > 2048) return false;
  try {
    const decoded = decodeURIComponent(path);
    return !decoded.startsWith('//') && !/[?#\\\u0000-\u001f\u007f]/.test(decoded)
      && !decoded.split('/').some(segment => segment === '.' || segment === '..');
  } catch {
    return false;
  }
}

export function dashboardRun(simulation: Pick<Simulation, 'id' | 'dashboardRequestPath'>) {
  const pathSuffix = simulation.dashboardRequestPath?.trim();
  if (!pathSuffix || !validDashboardPath(pathSuffix)) return null;
  return { id: simulation.id, data: { pathSuffix } };
}

// Blank requests a generated seed. Zero is an explicit, valid seed.
export function parseRunSeed(input: string): number | undefined | null {
  const value = input.trim();
  if (!value) return undefined;
  if (!/^\d+$/.test(value) || Number(value) > 0xffffffff) return null;
  return Number(value);
}
