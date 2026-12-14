import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../icons/icon';
import { AuthCard } from '../auth-card';

/**
 * Aviso de privacidade (rota pública `/privacidade`): os dados do cadastro (nome, e-mail, telefone, CEP, cidade e
 * estado), quem vê e até quando; o que a sessão guarda (IP e tipo de dispositivo e
 * de navegador), para quê, por quanto tempo e como é apagado. Texto mínimo, sujeito à revisão do dono do
 * produto antes da publicação (FR-061, R7).
 */
@Component({
  selector: 'gef-privacy-notice',
  imports: [AuthCard, Icon, RouterLink],
  template: `
    <gef-auth-card heading="Privacidade">
      <a
        cardTop
        class="-ml-2 -mt-2 mb-2 flex min-h-11 w-fit items-center gap-1 px-2 text-body-base text-gefinc-primary underline-offset-2 hover:underline"
        routerLink="/login"
      >
        <gef-icon name="chevron-left" [size]="16" />Voltar
      </a>
      <div class="space-y-6 text-body-base" data-testid="privacy-notice">
        <section class="space-y-2" aria-labelledby="privacy-signup">
          <h2 id="privacy-signup" class="text-title-md font-semibold">Dados do cadastro</h2>
          <p>
            Para criar a conta pedimos nome completo, e-mail, telefone com DDD, CEP, cidade e estado (a região sai
            do estado). Guardamos esses dados para identificar você, permitir a entrada com e-mail ou telefone e
            para a administração do Luna Fin saber quem usa o app e de onde.
          </p>
          <p>
            Quem vê: só você e a administração do Luna Fin. A administração não vê os seus dados financeiros
            (contas, lançamentos, saldos). Esses dados não são vendidos, não são usados para publicidade e não são
            compartilhados.
          </p>
          <p>
            Ao digitar o CEP, só o CEP é consultado no ViaCEP, um serviço gratuito, para preencher a cidade e o
            estado. Nenhum outro dado seu é enviado para lá.
          </p>
          <p>
            Por quanto tempo: enquanto a conta existir. Quando você exclui a conta, nome, e-mail, telefone, CEP,
            cidade e estado são apagados junto com ela.
          </p>
        </section>

        <section class="space-y-2" aria-labelledby="privacy-what">
          <h2 id="privacy-what" class="text-title-md font-semibold">O que guardamos das sessões</h2>
          <p>
            Cada vez que você entra, a sessão guarda o endereço IP e o tipo de dispositivo e de navegador usados
            (por exemplo, "Chrome em Windows"). Por isso não guardamos o texto completo que o navegador envia,
            só esse rótulo resumido.
          </p>
        </section>

        <section class="space-y-2" aria-labelledby="privacy-why">
          <h2 id="privacy-why" class="text-title-md font-semibold">Para quê</h2>
          <p>
            Para a segurança da sua conta: reconhecer acessos incomuns e permitir que a administração encerre uma
            sessão suspeita. Esses dados não são usados para publicidade nem compartilhados.
          </p>
        </section>

        <section class="space-y-2" aria-labelledby="privacy-how-long">
          <h2 id="privacy-how-long" class="text-title-md font-semibold">Por quanto tempo</h2>
          <p>
            Os dados da sessão ficam enquanto ela estiver aberta e por mais 30 dias depois de encerrada ou
            expirada. Registros de acesso de visitantes (quem não tem conta) são guardados por até 90 dias.
          </p>
          <p>
            O IP de tentativas de acesso negadas feitas por quem tem conta fica enquanto a conta existir e é
            apagado junto com a conta, quando você a exclui. A limpeza de 90 dias só atinge visitantes.
          </p>
        </section>

        <section class="space-y-2" aria-labelledby="privacy-erase">
          <h2 id="privacy-erase" class="text-title-md font-semibold">Como são apagados</h2>
          <p>
            Quando você exclui a conta, o IP e o dispositivo ligados a você são apagados. Os dados de visitantes
            são apagados automaticamente depois de 90 dias.
          </p>
          <p>
            Tentativas de login com senha errada ficam guardadas por até um dia, sem o e-mail, o telefone ou o IP
            em texto legível, só para bloquear quem tenta adivinhar senhas.
          </p>
        </section>

        <a class="gef-btn-secondary block w-full text-center" routerLink="/login">Voltar para o login</a>
      </div>
    </gef-auth-card>
  `,
})
export class PrivacyNoticePage {}
