import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error details are captured in state and displayed via the fallback UI.
  }

  private handleReturnHome = (): void => {
    this.setState({ hasError: false, message: '' });
    window.location.assign('/');
  };

  private handleRetry = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <main id="main-content" className="page-shell" tabIndex={-1}>
          <div className="state-panel" role="alert">
            <h1>Workspace Error</h1>
            <p>{this.state.message}</p>
            <div className="state-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={this.handleReturnHome}
              >
                Return to Games Archive
              </button>
              <button
                type="button"
                className="btn btn-subtle"
                onClick={this.handleRetry}
              >
                Retry View
              </button>
            </div>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
