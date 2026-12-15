import { Route } from '@angular/router';
import {
  ProfilePage,
  ForgotPassword,
  InvitationAccept,
  Login,
  PrivacyNoticePage,
  Register,
  ResetPassword,
  DashboardPage,
  authGuard,
} from '@gefinc/ui-shared';
import { adminGuard } from './admin/admin.guard';
import { Shell } from './layout/shell';

/**
 * Rotas públicas (login, cadastro, recuperação de senha) e a área autenticada dentro do {@link Shell}.
 * Cada história acrescenta as suas rotas, carregadas sob demanda.
 */
export const appRoutes: Route[] = [
  { path: 'login', component: Login },
  { path: 'register', component: Register },
  { path: 'invitations/:token', component: InvitationAccept },
  { path: 'convite/:token', redirectTo: 'invitations/:token' },
  {
    path: 'forgot-password',
    component: ForgotPassword,
  },
  {
    path: 'reset-password',
    component: ResetPassword,
  },
  { path: 'privacidade', component: PrivacyNoticePage },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        component: DashboardPage,
      },
      {
        path: 'transactions',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.TransactionsPage),
      },
      {
        path: 'invoices',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.InvoicesPage),
      },
      {
        path: 'compare',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.MonthCompare),
      },
      {
        path: 'cashflow',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.CashflowPage),
      },
      {
        path: 'categories',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.CategoriesPage),
      },
      {
        path: 'accounts',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.AccountsPage),
      },
      {
        path: 'transfers',
        loadComponent: () => import('@gefinc/ui-shared/pages').then((m) => m.TransfersPage),
      },
      {
        path: 'settings',
        component: ProfilePage,
      },
      {
        path: 'admin',
        canActivate: [adminGuard],
        loadChildren: () => import('./admin/admin.routes').then((m) => m.adminRoutes),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
