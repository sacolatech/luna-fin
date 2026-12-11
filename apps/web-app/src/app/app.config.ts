import { registerLocaleData } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import localePt from '@angular/common/locales/pt';
import { ApplicationConfig, LOCALE_ID, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withNavigationErrorHandler } from '@angular/router';
import { authInterceptor, provideGlass, provideTheme } from '@gefinc/ui-shared';
import { appRoutes } from './app.routes';
import { provideSession } from './core/session.providers';
import { applyViewPreference } from './core/view-preference';
import { isStaleChunkError, reloadForNewVersion } from './core/stale-build';

registerLocaleData(localePt);

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideAppInitializer(() => applyViewPreference()),
    provideRouter(
      appRoutes,
      withComponentInputBinding(),
      // Tela que não carrega porque o site foi atualizado com a página aberta: recarrega já no destino.
      withNavigationErrorHandler((event) => {
        if (isStaleChunkError(event.error)) {
          reloadForNewVersion(event.url);
        }
      }),
    ),
    provideHttpClient(withInterceptors([authInterceptor])),
    { provide: LOCALE_ID, useValue: 'pt-BR' },
    provideSession(),
    provideTheme(),
    provideGlass(),
  ],
};
