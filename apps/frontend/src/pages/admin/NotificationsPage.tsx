import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import Topbar from '../../components/layout/Topbar';
import EmptyState from '../../components/ui/EmptyState';
import Spinner from '../../components/ui/Spinner';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import type { Channel, NotificationRecord } from '../../types';

const CHANNELS: Channel[] = ['EMAIL', 'SLACK', 'SMS', 'WEBHOOK', 'IN_APP'];

export default function NotificationsPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [recipientUserId, setRecipientUserId] = useState('');
  const [channel, setChannel] = useState<Channel>('EMAIL');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/notifications', { params: { limit: 50 } });
      const data = res.data;
      setItems(Array.isArray(data) ? data : data?.items ?? []);
    } catch (e) {
      setError(errorMessage(e, 'Failed to load notifications'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSending(true);
    setSendError('');
    try {
      await api.post('/notifications', {
        recipientUserId,
        channel,
        subject,
        message
      });
      setRecipientUserId('');
      setSubject('');
      setMessage('');
      load();
    } catch (e) {
      setSendError(errorMessage(e, 'Could not send notification'));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Topbar title="Notifications" subtitle="Send and review outbound notifications" />
      <div className="page">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 14, alignItems: 'start' }}>
          <div className="card card-pad">
            <div className="section-title" style={{ fontSize: 15, marginBottom: 16 }}>
              Send a notification
            </div>
            {sendError ? <div className="error-banner">{sendError}</div> : null}
            <form onSubmit={send}>
              <div className="field">
                <label className="field-label">Recipient user ID</label>
                <input
                  className="input"
                  value={recipientUserId}
                  onChange={(e) => setRecipientUserId(e.target.value)}
                  minLength={3}
                  required
                />
              </div>
              <div className="field">
                <label className="field-label">Channel</label>
                <select className="select" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
                  {CHANNELS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">Subject</label>
                <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} required />
              </div>
              <div className="field">
                <label className="field-label">Message</label>
                <textarea
                  className="input"
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  maxLength={5000}
                  required
                />
              </div>
              <button className="btn btn-primary" style={{ width: '100%' }} disabled={sending}>
                <Send size={14} /> {sending ? 'Sending…' : 'Send notification'}
              </button>
            </form>
          </div>

          <div className="table-wrap">
            {loading ? (
              <div style={{ padding: 32, display: 'grid', placeItems: 'center' }}>
                <Spinner />
              </div>
            ) : error ? (
              <div style={{ padding: 20 }}>
                <div className="error-banner">{error}</div>
              </div>
            ) : items.length === 0 ? (
              <EmptyState title="No notifications sent yet" />
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Channel</th>
                    <th>Recipient</th>
                    <th>Status</th>
                    <th>Sent</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((n) => (
                    <tr key={n.id}>
                      <td style={{ fontWeight: 600 }}>{n.subject}</td>
                      <td>{n.channel}</td>
                      <td style={{ color: 'var(--text-faint)' }}>{n.recipientUserId}</td>
                      <td style={{ color: 'var(--text-faint)' }}>{n.status}</td>
                      <td style={{ color: 'var(--text-faint)' }}>{new Date(n.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
