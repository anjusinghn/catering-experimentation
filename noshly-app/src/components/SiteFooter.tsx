import { Link } from '@tanstack/react-router'

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <div className="site-footer__copy">
          <p>© 2026 Noshly · A/B Experimentation Prototype</p>
          <p className="site-footer__secondary">
            Built to explore product experimentation and data-driven decisions.
            Simulated orders only.
          </p>
        </div>
        <Link
          to="/reports/$version"
          params={{ version: '1' }}
          search={{ view: 'results', page: 1 }}
        >
          Experiment Lab
        </Link>
      </div>
    </footer>
  )
}
