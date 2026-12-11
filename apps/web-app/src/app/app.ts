import { Component, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { ToastHost } from '@gefinc/ui-shared';
import { startTableLabels } from './core/table-labels';

@Component({
  imports: [RouterOutlet, ToastHost],
  selector: 'gef-root',
  template: '<router-outlet /><gef-toast-host />',
})
export class App {
  constructor() {
    if (isPlatformBrowser(inject(PLATFORM_ID)) && typeof MutationObserver !== 'undefined') {
      startTableLabels();
    }
  }
}
