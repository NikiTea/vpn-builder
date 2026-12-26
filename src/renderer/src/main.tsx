import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

interface ErrorBoundaryState {
  error: Error | null;
  stopping: boolean;
  stopMessage: string;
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
    this.setState({ stopping: true, stopMessage: '' });
    try {
      await window.vpnApi?.stopMyVpn();
      this.setState({ stopMessage: 'VPN и системный прокси остановлены.' });
    } catch (err) {
      this.setState({ stopMessage: `Не удалось остановить VPN: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      this.setState({ stopping: false });
    }
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main style={{ maxWidth: 560, margin: '64px auto', padding: '0 20px' }}>
        <section className="card" role="alert">
          <h1>Произошла ошибка интерфейса</h1>
          <p className="muted">
            Приложение столкнулось с непредвиденной ошибкой. Вы можете перезагрузить окно или экстренно остановить VPN и системный прокси.
          </p>
          <pre className="update-changelog mono">{this.state.error.message || String(this.state.error)}</pre>
          {this.state.stopMessage && <p className="muted">{this.state.stopMessage}</p>}
          <div className="row-wrap">
            <button type="button" className="primary" onClick={() => window.location.reload()}>
              Перезагрузить
            </button>
            {window.vpnApi && (
              <button
                type="button"
                className="danger"
                disabled={this.state.stopping}
                onClick={() => void this.handleEmergencyStop()}
              >
                {this.state.stopping ? 'Останавливаем…' : 'Остановить VPN'}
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
