import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { environment } from '../../environments/environment';
import {
  ChatAnswerError,
  type ChatRequest,
  OUTCOME_TEXT,
  readScreen,
  readTriage,
  type ScreenAnswer,
  screenRequest,
  type TriageAnswer,
  triageRequest,
} from './chat-client';

type PanelState =
  | { kind: 'idle' }
  | { kind: 'loading'; asked: string }
  | { kind: 'screen'; answer: ScreenAnswer }
  | { kind: 'result'; asked: string; answer: TriageAnswer }
  | { kind: 'error'; message: string };

/** The assistant: what this screen does, and reports sent to the triage service. */
@Component({
  selector: 'app-chat-panel',
  templateUrl: './chat-panel.component.html',
  styleUrl: './chat-panel.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatPanelComponent {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly baseUrl = environment.chatServiceUrl;

  readonly open = signal(false);
  readonly draft = signal('');
  readonly state = signal<PanelState>({ kind: 'idle' });
  readonly outcomeText = computed(() => {
    const s = this.state();
    return s.kind === 'result' ? OUTCOME_TEXT[s.answer.outcome] : '';
  });

  toggle() {
    this.open.update((o) => !o);
  }

  askAboutScreen() {
    this.send(screenRequest(this.baseUrl, this.router.url), 'What does this screen do?', (json) => ({
      kind: 'screen',
      answer: readScreen(json),
    }));
  }

  report() {
    const asked = this.draft();
    let request: ChatRequest;
    try {
      request = triageRequest(this.baseUrl, asked);
    } catch (err) {
      this.state.set({ kind: 'error', message: (err as Error).message });
      return;
    }
    this.send(request, asked, (json) => ({
      kind: 'result',
      asked,
      answer: readTriage(json),
    }));
  }

  private send(
    request: ChatRequest,
    asked: string,
    read: (json: unknown) => PanelState,
  ) {
    this.state.set({ kind: 'loading', asked });
    const call =
      request.method === 'GET'
        ? this.http.get<unknown>(request.url)
        : this.http.post<unknown>(request.url, request.body);
    call.subscribe({
      next: (json) => {
        try {
          this.state.set(read(json));
          this.draft.set('');
        } catch (err) {
          this.state.set({
            kind: 'error',
            message:
              err instanceof ChatAnswerError
                ? err.message
                : 'Something went wrong.',
          });
        }
      },
      error: () =>
        this.state.set({
          kind: 'error',
          message: 'The assistant could not be reached right now.',
        }),
    });
  }
}
