import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const APPS_SRC = path.resolve(process.cwd(), 'apps/src');

function walkFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath));
    } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('Phase 3: Design system compliance and three isolated role shells', () => {
  it('enforces strict light-theme design tokens with zero uppercase, monospace, glass/glow, emoji, or demo credentials', () => {
    const files = walkFiles(APPS_SRC);
    expect(files.length).toBeGreaterThan(10);

    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(APPS_SRC, file);
      expect(content, `${rel} must not use text-transform: uppercase`).not.toMatch(/text-transform\s*:\s*uppercase/i);
      expect(content, `${rel} must not use monospace UI text`).not.toMatch(/\bmonospace\b/i);
      expect(content, `${rel} must not use glassmorphism backdrop-filter`).not.toMatch(/backdrop-filter/i);
      expect(content, `${rel} must not use emoji icons`).not.toMatch(emojiRegex);
      expect(content, `${rel} must not expose demo credentials`).not.toMatch(/Admin@BLR2026!|Driver@BLR2026!|Customer@BLR2026!/);
    }
  });

  it('strictly isolates navigation across Customer, Driver, and Admin shells and keeps /internal/health hidden from nav', () => {
    const customerLayout = fs.readFileSync(path.join(APPS_SRC, 'customer/CustomerLayout.tsx'), 'utf8');
    const driverLayout = fs.readFileSync(path.join(APPS_SRC, 'driver/DriverLayout.tsx'), 'utf8');
    const adminLayout = fs.readFileSync(path.join(APPS_SRC, 'admin/AdminLayout.tsx'), 'utf8');

    // Customer nav has zero driver or admin links
    expect(customerLayout).toContain('/customer/orders');
    expect(customerLayout).toContain('bottom-tab-bar');
    expect(customerLayout).not.toContain('/driver');
    expect(customerLayout).not.toContain('/admin');
    expect(customerLayout).not.toContain('/internal/health');

    // Driver nav has zero customer or admin links
    expect(driverLayout).toContain('/driver/job');
    expect(driverLayout).toContain('bottom-tab-bar');
    expect(driverLayout).not.toContain('/customer');
    expect(driverLayout).not.toContain('/admin');
    expect(driverLayout).not.toContain('/internal/health');

    // Admin nav has zero customer or driver-app links and hides /internal/health
    expect(adminLayout).toContain('/admin/orders');
    expect(adminLayout).toContain('/admin/drivers');
    expect(adminLayout).toContain('/admin/live-map');
    expect(adminLayout).toContain('/admin/analytics');
    expect(adminLayout).not.toContain('/customer');
    expect(adminLayout).not.toContain('/driver/job');
    expect(adminLayout).not.toContain('/internal/health');
  });

  it('wires real /api/v1 endpoints with loading, empty, and error states in all role shells', () => {
    const customerHome = fs.readFileSync(path.join(APPS_SRC, 'customer/CustomerHomePage.tsx'), 'utf8');
    const driverHome = fs.readFileSync(path.join(APPS_SRC, 'driver/DriverHomePage.tsx'), 'utf8');
    const adminOverview = fs.readFileSync(path.join(APPS_SRC, 'admin/AdminOverviewPage.tsx'), 'utf8');

    expect(customerHome).toContain('/api/v1/customer/orders');
    expect(customerHome).toContain('CardSkeleton');
    expect(customerHome).toContain('EmptyState');
    expect(customerHome).toContain('ErrorState');

    expect(driverHome).toContain('/api/v1/driver/orders');
    expect(driverHome).toContain('CardSkeleton');
    expect(driverHome).toContain('EmptyState');
    expect(driverHome).toContain('ErrorState');

    expect(adminOverview).toContain('/api/v1/admin/orders');
    expect(adminOverview).toContain('/api/v1/admin/drivers');
    expect(adminOverview).toContain('CardSkeleton');
    expect(adminOverview).toContain('EmptyState');
    expect(adminOverview).toContain('ErrorState');
  });
});
