import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Activity, BrainCircuit, CheckCircle2, Github, Instagram, Linkedin, Mail, Radio, ShieldCheck, Workflow } from 'lucide-react';
import { Wordmark } from '../../components/brand/Logo';
import { useAuth } from '../../lib/auth';
import { AUTHOR } from '../../lib/contact';
import { billingApi, formatMoney } from '../../lib/api';
import type { PublicPricing } from '../../types';

const FEATURES = [
  {
    icon: Radio,
    title: 'Declare and coordinate',
    body: 'Severity-ranked incidents with an enforced lifecycle, responders, comments, attachments, and a complete activity timeline — updated live for everyone on the team.'
  },
  {
    icon: Workflow,
    title: 'Events that never get lost',
    body: 'Every state change is committed together with its event in a transactional outbox, published with broker confirms, and consumed idempotently with bounded retries and dead-letter queues.'
  },
  {
    icon: BrainCircuit,
    title: 'Evidence-grounded AI',
    body: 'An investigation agent that may only call read-only, tenant-scoped tools, retrieves your runbooks with hybrid keyword + semantic search, and separates evidence from hypotheses.'
  },
  {
    icon: ShieldCheck,
    title: 'Multi-tenant by design',
    body: 'Organization scope is derived from the token on every route, query, cache key, socket room, file, and AI tool — never from client input. Every security fix ships with a regression test.'
  },
  {
    icon: Activity,
    title: 'Operable',
    body: 'Prometheus metrics on every service, outbox backlog and dead-letter alerts, a provisioned Grafana dashboard, health checks, and a fail-safe migration gate.'
  }
];

const ICONS: Record<string, typeof Github> = { GitHub: Github, LinkedIn: Linkedin, Instagram: Instagram };

export default function LandingPage() {
  const { user, loading } = useAuth();
  const [pricing, setPricing] = useState<PublicPricing | null>(null);
  useEffect(() => {
    billingApi.pricing().then(setPricing).catch(() => undefined);
  }, []);
  if (!loading && user) return <Navigate to="/dashboard" replace />;

  return (
    <div className="landing">
      <header className="landing-nav">
        <Link to="/" className="brand" aria-label="IncidentFlow home">
          <Wordmark />
        </Link>
        <nav className="landing-nav-links" aria-label="Primary">
          <a href="#features">Features</a>
          <a href="#pricing">Pricing</a>
          <a href="#architecture">Architecture</a>
          <a href="#contact">Contact</a>
          <Link to="/login" className="btn btn-primary btn-sm">
            Sign in
          </Link>
        </nav>
      </header>

      <main>
        <section className="hero">
          <p className="eyebrow">Incident management · Reliability engineering · AI investigation</p>
          <h1 className="hero-title">
            Resolve incidents with a system you can <span className="brand-accent">trust under failure</span>.
          </h1>
          <p className="hero-sub">
            IncidentFlow brings declaration, coordination, real-time timelines, analytics, and evidence-backed AI investigation into one
            multi-tenant platform — engineered so the incident tool keeps its promises even when the infrastructure doesn't.
          </p>
          <div className="hero-actions">
            <Link to="/login?mode=register" className="btn btn-primary">
              Create a workspace
            </Link>
            <Link to="/login" className="btn btn-secondary">
              Sign in
            </Link>
          </div>
          <p className="hero-credit">
            Designed and built by <strong>{AUTHOR.name}</strong>
          </p>
        </section>

        <section id="features" className="landing-section" aria-labelledby="features-title">
          <h2 id="features-title" className="landing-h2">
            What it does
          </h2>
          <div className="feature-grid">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <article className="feature-card" key={title}>
                <Icon size={20} aria-hidden="true" />
                <h3>{title}</h3>
                <p>{body}</p>
              </article>
            ))}
          </div>
        </section>

        {pricing ? (
          <section id="pricing" className="landing-section" aria-labelledby="pricing-title">
            <h2 id="pricing-title" className="landing-h2">
              Simple pricing
            </h2>
            <p className="hero-sub" style={{ textAlign: 'center', marginBottom: 24 }}>
              Start with a {pricing.trialDays}-day free trial — no card required. Then one plan with everything included, billed monthly with autopay. Cancel
              anytime.
            </p>
            <div className="price-grid price-grid-center">
              {pricing.priceOptions.map((option) => (
                <article className="price-card" key={option.provider}>
                  <div className="metric-label">{pricing.name}</div>
                  <div className="price-amount">
                    {formatMoney(option.amountMinor, option.currency)}
                    <span>/month per organization</span>
                  </div>
                  <div className="metric-hint">{option.currency === 'INR' ? 'India · UPI Autopay, cards, net banking' : 'International · cards, Apple Pay, Google Pay'}</div>
                  <ul className="feature-list">
                    {pricing.features.map((f) => (
                      <li key={f}>
                        <CheckCircle2 size={15} aria-hidden="true" /> {f}
                      </li>
                    ))}
                  </ul>
                  <Link to="/login?mode=register" className="btn btn-primary">
                    Start free trial
                  </Link>
                </article>
              ))}
            </div>
          </section>
        ) : null}

        <section id="architecture" className="landing-section" aria-labelledby="arch-title">
          <h2 id="arch-title" className="landing-h2">
            How it is built
          </h2>
          <div className="arch-grid">
            <div className="arch-col">
              <h3>Edge</h3>
              <p>Nginx serves the React SPA and proxies APIs same-origin with rate limits, strict CSP, and internal-route blocking.</p>
            </div>
            <div className="arch-col">
              <h3>Services</h3>
              <p>NestJS services for auth, incidents, notifications, analytics, audit, files, AI, and a scheduler — each owning its own PostgreSQL schema.</p>
            </div>
            <div className="arch-col">
              <h3>Backbone</h3>
              <p>RabbitMQ topic exchange fed by transactional outboxes, Redis for idempotency and caching, MinIO for files, Socket.IO for live updates.</p>
            </div>
          </div>
        </section>

        <section id="contact" className="landing-section contact" aria-labelledby="contact-title">
          <h2 id="contact-title" className="landing-h2">
            Get in touch
          </h2>
          <p className="hero-sub">
            Interested in IncidentFlow, the engineering behind it, or working together? Reach out to {AUTHOR.name}.
          </p>
          <div className="contact-links">
            <a className="contact-link" href={`mailto:${AUTHOR.email}`}>
              <Mail size={18} aria-hidden="true" /> {AUTHOR.email}
            </a>
            {AUTHOR.links.map(({ label, href }) => {
              const Icon = ICONS[label];
              return (
                <a className="contact-link" key={label} href={href} target="_blank" rel="noopener noreferrer">
                  <Icon size={18} aria-hidden="true" /> {label}
                </a>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <span>
          © {new Date().getFullYear()} IncidentFlow by {AUTHOR.name}
        </span>
        <nav className="footer-links" aria-label="Legal">
          <Link to="/terms">Terms</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/refunds">Refunds & cancellation</Link>
          <a href={`mailto:${AUTHOR.email}`}>Contact</a>
        </nav>
      </footer>
    </div>
  );
}
