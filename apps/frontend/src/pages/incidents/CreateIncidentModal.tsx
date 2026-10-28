import { FormEvent, useEffect, useState } from 'react';
import Modal from '../../components/ui/Modal';
import { api, errorMessage } from '../../lib/api';
import { isOpsRole, useAuth } from '../../lib/auth';
import { newId } from '../../lib/ids';
import type { Incident, IncidentSeverity, Service } from '../../types';

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);

export default function CreateIncidentModal({
  onClose,
  onCreated
}: {
  onClose: () => void;
  onCreated: (incident: Incident) => void;
}) {
  const { user } = useAuth();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity>('SEV3');
  const [serviceId, setServiceId] = useState('');
  const [services, setServices] = useState<Service[] | null>(null);
  const [servicesError, setServicesError] = useState('');
  const [newService, setNewService] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // One key per declaration attempt: retries and double-submits of the same
  // form replay the first result instead of creating duplicates.
  const [idempotencyKey] = useState(newId);

  useEffect(() => {
    api
      .get<Service[]>('/services')
      .then((res) => {
        setServices(res.data);
        if (res.data.length === 1) setServiceId(res.data[0].id);
      })
      .catch((e) => setServicesError(errorMessage(e, 'Could not load services')));
  }, []);

  const addService = async () => {
    setServicesError('');
    try {
      const res = await api.post<Service>('/services', { name: newService.trim(), slug: slugify(newService) });
      setServices((prev) => [...(prev ?? []), res.data]);
      setServiceId(res.data.id);
      setNewService('');
    } catch (e) {
      setServicesError(errorMessage(e, 'Could not register service'));
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/incidents', { title, description, severity, serviceId }, { headers: { 'x-idempotency-key': idempotencyKey } });
      onCreated(res.data);
    } catch (e) {
      setError(errorMessage(e, 'Could not create incident'));
    } finally {
      setBusy(false);
    }
  };

  const noServices = services !== null && services.length === 0;

  return (
    <Modal
      title="Declare a new incident"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose} type="button">
            Cancel
          </button>
          <button className="btn btn-primary" form="create-incident-form" disabled={busy || !serviceId}>
            {busy ? 'Creating…' : 'Declare incident'}
          </button>
        </>
      }
    >
      <form onSubmit={submit} id="create-incident-form">
        {error ? (
          <div className="error-banner" role="alert">
            {error}
          </div>
        ) : null}
        <div className="field">
          <label className="field-label" htmlFor="ci-title">
            Title
          </label>
          <input id="ci-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} minLength={5} maxLength={200} placeholder="What is happening?" required />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="ci-desc">
            Description
          </label>
          <textarea
            id="ci-desc"
            className="input"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            minLength={10}
            maxLength={10000}
            placeholder="Customer impact, scope, what you've already checked…"
            required
          />
        </div>
        <div className="form-grid-2">
          <div className="field">
            <label className="field-label" htmlFor="ci-sev">
              Severity
            </label>
            <select id="ci-sev" className="select" value={severity} onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}>
              <option value="SEV1">SEV1 — Critical</option>
              <option value="SEV2">SEV2 — Major</option>
              <option value="SEV3">SEV3 — Minor</option>
              <option value="SEV4">SEV4 — Low</option>
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="ci-svc">
              Affected service
            </label>
            <select id="ci-svc" className="select" value={serviceId} onChange={(e) => setServiceId(e.target.value)} required disabled={!services?.length}>
              <option value="">{services === null ? 'Loading…' : services.length ? 'Select a service' : 'No services yet'}</option>
              {services?.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        {servicesError ? (
          <div className="field-error" role="alert">
            {servicesError}
          </div>
        ) : null}
        {noServices && isOpsRole(user?.role) ? (
          <div className="inline-callout">
            <label className="field-label" htmlFor="ci-newsvc">
              Register your first service
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input id="ci-newsvc" className="input" placeholder="e.g. Checkout API" value={newService} maxLength={100} onChange={(e) => setNewService(e.target.value)} />
              <button type="button" className="btn btn-secondary" onClick={addService} disabled={newService.trim().length < 2}>
                Add
              </button>
            </div>
          </div>
        ) : null}
        {noServices && !isOpsRole(user?.role) ? (
          <p className="field-hint">Your organization has no services yet. Ask an owner or admin to register one.</p>
        ) : null}
      </form>
    </Modal>
  );
}
