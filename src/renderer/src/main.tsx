import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/manrope';
import App from './App';
import './utilities.generated.css';
import './styles.css';
import './styles/desktop.css';
import './components/Starfield.css';

interface ErrorBoundaryState {
  error: Error | null;
  stopping: boolean;
  stopMessage: string;
}

function isEnglishUi(): boolean {
  try {
    const lang = document.documentElement.lang || navigator.language || '';
    return lang.toLowerCase().startsWith('en');
  } catch {
    return false;
  }
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, stopping: false, stopMessage: '' };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[VPN Builder] Unhandled renderer error:', error);
  }

  handleEmergencyStop = async () => {
    if (this.state.stopping) return;
    const en = isEnglishUi();
    this.setState({ stopping: true, stopMessage: '' });
    try {
      await window.vpnApi?.stopMyVpn();
      this.setState({ stopMessage: en ? 'VPN and system proxy stopped.' : 'VPN и системный прокси остановлены.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setState({ stopMessage: en ? `Failed to stop VPN: ${msg}` : `Не удалось остановить VPN: ${msg}` });
    } finally {
      this.setState({ stopping: false });
    }
  };

  render() {
    if (!this.state.error) return this.props.children;
    const en = isEnglishUi();
    return (
      <main style={{ maxWidth: 560, margin: '64px auto', padding: '0 20px' }}>
        <section className="card" role="alert">
          <h1>{en ? 'Interface error occurred' : 'Произошла ошибка интерфейса'}</h1>
          <p className="muted">
            {en
              ? 'The app encountered an unexpected error. You can reload the window or stop the VPN and system proxy immediately.'
              : 'Приложение столкнулось с непредвиденной ошибкой. Вы можете перезагрузить окно или экстренно остановить VPN и системный прокси.'}
          </p>
          <pre className="update-changelog mono">{this.state.error.message || String(this.state.error)}</pre>
          {this.state.stopMessage && <p className="muted">{this.state.stopMessage}</p>}
          <div className="row-wrap">
            <button type="button" className="primary" onClick={() => window.location.reload()}>
              {en ? 'Reload' : 'Перезагрузить'}
            </button>
            {window.vpnApi && (
              <button
                type="button"
                className="danger"
                disabled={this.state.stopping}
                onClick={() => void this.handleEmergencyStop()}
              >
                {this.state.stopping
                  ? en ? 'Stopping…' : 'Останавливаем…'
                  : en ? 'Stop VPN' : 'Остановить VPN'}
              </button>
            )}
          </div>
        </section>
      </main>
    );
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
