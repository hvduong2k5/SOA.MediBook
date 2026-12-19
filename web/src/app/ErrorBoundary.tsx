import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportClientError } from '@/lib/telemetry';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    reportClientError(error, {
      boundary: 'root',
      hasComponentStack: Boolean(info.componentStack),
    });
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <main className="error-boundary-card" role="alert">
          <h1>Đã xảy ra lỗi giao diện</h1>
          <p>Vui lòng tải lại trang hoặc thử lại sau.</p>
          <button
            type="button"
            className="error-boundary-btn"
            onClick={() => window.location.reload()}
          >
            Tải lại trang
          </button>
        </main>
      );
    }

    return this.props.children;
  }
}
