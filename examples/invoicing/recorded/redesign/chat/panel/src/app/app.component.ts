import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ChatPanelComponent } from './chat/chat-panel.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ChatPanelComponent],
  template: `<router-outlet /><app-chat-panel />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {}
