import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Plus, Truck, X } from 'lucide-react';
import {
  formatDisplayName,
  isValidEmail,
  normalizeEmail,
  normalizeIndianPhone,
  validatePasswordRules,
  type AdminDriverSummary,
  type UserPublic,
  type VehicleType,
} from '@aerotrack/shared';
import { apiFetch, ApiClientError } from '../lib/api.ts';
import { useRealtimeSync } from '../lib/socket.ts';
import {
  EmptyState,
  ErrorState,
  PresenceBadge,
  StatusBadge,
  TableSkeleton,
  formatVehicleType,
} from '../design-system/components.tsx';
import { useDialogAccessibility } from '../design-system/useDialogA11y.ts';

export function AdminDriversPage() {
  useRealtimeSync();
  const queryClient = useQueryClient();

  const [showAddModal, setShowAddModal] = useState(false);
  const addModalRef = useRef<HTMLDivElement | null>(null);
  useDialogAccessibility(showAddModal, () => setShowAddModal(false), addModalRef);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleType>('TWO_WHEELER');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Drivers — AeroTrack Admin';
  }, []);

  const driversQuery = useQuery({
    queryKey: ['admin', 'drivers'],
    queryFn: () => apiFetch<{ drivers: AdminDriverSummary[] }>('/api/v1/admin/drivers'),
  });

  const addDriverMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ driver: UserPublic }>('/api/v1/admin/drivers', {
        method: 'POST',
        body: JSON.stringify({
          fullName: formatDisplayName(fullName.trim()),
          email: normalizeEmail(email),
          phone: normalizeIndianPhone(phone) ?? phone.trim(),
          vehicleType,
          vehicleNumber: vehicleNumber.trim().toUpperCase(),
          tempPassword,
        }),
      }),
    onSuccess: () => {
      setShowAddModal(false);
      setFullName('');
      setEmail('');
      setPhone('');
      setVehicleNumber('');
      setTempPassword('');
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'drivers'] });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiClientError ? err.message : 'Unable to create driver account.',
      );
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ driverId, isActive }: { driverId: string; isActive: boolean }) =>
      apiFetch<{ driver: UserPublic }>(`/api/v1/admin/drivers/${driverId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: () => {
      setStatusError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'drivers'] });
    },
    onError: (err) => {
      setStatusError(
        err instanceof ApiClientError ? err.message : 'Unable to update driver account status.',
      );
    },
  });

  function handleAddSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (fullName.trim().length < 2) {
      setFormError('Driver name must be at least 2 characters.');
      return;
    }
    if (!isValidEmail(email)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (!normalizeIndianPhone(phone)) {
      setFormError('Please enter a valid 10-digit Indian mobile number starting with 6-9 (optional +91).');
      return;
    }
    if (!/^KA-\d{2}-[A-Z]{1,2}-\d{4}$/i.test(vehicleNumber.trim())) {
      setFormError('Vehicle number must follow Karnataka format (e.g. KA-01-AB-1234).');
      return;
    }
    const pwCheck = validatePasswordRules(tempPassword, 'Temporary password');
    if (!pwCheck.valid) {
      setFormError(pwCheck.error!);
      return;
    }
    addDriverMutation.mutate();
  }

  const drivers = driversQuery.data?.drivers ?? [];
  const onlineCount = drivers.filter((d) => d.isActive && d.isOnline).length;

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Drivers</h1>
          <p className="page-subtitle">
            {driversQuery.isLoading
              ? 'Loading Bengaluru delivery partners…'
              : `${onlineCount} online of ${drivers.length} delivery partners`}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            setFormError(null);
            setShowAddModal(true);
          }}
        >
          <Plus size={16} strokeWidth={2} />
          <span>Add driver</span>
        </button>
      </div>

      {statusError && (
        <div className="alert-error" role="alert">
          <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{statusError}</span>
        </div>
      )}

      {driversQuery.isLoading && <TableSkeleton rows={6} columns={6} />}

      {driversQuery.isError && (
        <ErrorState
          title="Could not load drivers"
          message={driversQuery.error instanceof Error ? driversQuery.error.message : undefined}
          onRetry={() => void driversQuery.refetch()}
        />
      )}

      {!driversQuery.isLoading && !driversQuery.isError && drivers.length === 0 && (
        <EmptyState
          icon={<Truck size={20} strokeWidth={1.8} />}
          title="No drivers added yet"
          description="Add delivery partners to start dispatching orders across Bengaluru."
        />
      )}

      {!driversQuery.isLoading && !driversQuery.isError && drivers.length > 0 && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Driver</th>
                <th>Vehicle</th>
                <th>Status</th>
                <th>Active job</th>
                <th>Today&apos;s deliveries</th>
                <th>Account</th>
              </tr>
            </thead>
            <tbody>
              {drivers.map((driver) => (
                <tr key={driver.id}>
                  <td>
                    <div style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                      {formatDisplayName(driver.fullName)}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                      {driver.phone} · {driver.email}
                    </div>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <div style={{ fontWeight: 500 }}>{formatVehicleType(driver.vehicleType)}</div>
                    {driver.vehicleNumber && (
                      <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                        {driver.vehicleNumber}
                      </div>
                    )}
                  </td>
                  <td>
                    {!driver.isActive ? (
                      <span className="status-badge status-badge-danger">
                        <span className="status-dot" aria-hidden="true" />
                        <span>Disabled</span>
                      </span>
                    ) : (
                      <PresenceBadge online={driver.isOnline} />
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {driver.activeOrderNumber && driver.activeOrderStatus ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 600 }}>{driver.activeOrderNumber}</span>
                        <StatusBadge status={driver.activeOrderStatus} />
                      </div>
                    ) : (
                      <span style={{ color: 'var(--color-ink-muted)' }}>None</span>
                    )}
                  </td>
                  <td style={{ fontWeight: 600 }}>{driver.todayDeliveriesCount}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${driver.isActive ? 'btn-danger-outline' : 'btn-secondary'}`}
                      disabled={toggleStatusMutation.isPending}
                      onClick={() =>
                        toggleStatusMutation.mutate({
                          driverId: driver.id,
                          isActive: !driver.isActive,
                        })
                      }
                    >
                      {driver.isActive ? 'Disable' : 'Enable'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showAddModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-driver-title"
          onClick={() => setShowAddModal(false)}
        >
          <div className="modal-dialog stack-md" ref={addModalRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 id="add-driver-title" className="section-heading" style={{ margin: 0 }}>
                Add delivery partner
              </h2>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setShowAddModal(false)}
                aria-label="Close modal"
              >
                <X size={18} strokeWidth={2} />
              </button>
            </div>
            <p className="page-subtitle">
              The driver will be asked to choose a personal password when they first sign in.
            </p>

            {formError && (
              <div className="alert-error" role="alert">
                <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{formError}</span>
              </div>
            )}

            <form className="form-stack" onSubmit={handleAddSubmit} noValidate>
              <div className="field-group">
                <label htmlFor="drv-name" className="field-label">
                  Full name
                </label>
                <input
                  id="drv-name"
                  type="text"
                  required
                  className="field-input"
                  placeholder="Chethan Kumar"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </div>

              <div className="grid-2">
                <div className="field-group">
                  <label htmlFor="drv-email" className="field-label">
                    Email address
                  </label>
                  <input
                    id="drv-email"
                    type="email"
                    required
                    className="field-input"
                    placeholder="chethan@aerotrack.in"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="drv-phone" className="field-label">
                    Phone number
                  </label>
                  <input
                    id="drv-phone"
                    type="tel"
                    required
                    className="field-input"
                    placeholder="+91 98450 55667"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="field-group">
                  <label htmlFor="drv-vehicle-type" className="field-label">
                    Vehicle type
                  </label>
                  <select
                    id="drv-vehicle-type"
                    className="field-input"
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                  >
                    <option value="TWO_WHEELER">Two-wheeler</option>
                    <option value="CARGO_AUTO">Cargo auto</option>
                    <option value="MINI_TRUCK">Mini truck</option>
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="drv-vehicle-number" className="field-label">
                    Vehicle registration
                  </label>
                  <input
                    id="drv-vehicle-number"
                    type="text"
                    required
                    className="field-input"
                    placeholder="KA-01-AB-1234"
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value)}
                  />
                </div>
              </div>

              <div className="field-group">
                <label htmlFor="drv-temp-pw" className="field-label">
                  Temporary password
                </label>
                <input
                  id="drv-temp-pw"
                  type="password"
                  required
                  minLength={8}
                  className="field-input"
                  placeholder="At least 8 characters"
                  value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowAddModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={addDriverMutation.isPending}
                >
                  {addDriverMutation.isPending ? 'Creating…' : 'Create driver'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
