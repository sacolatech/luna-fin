import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { SavingsBox, SavingsBoxInput, SavingsBoxUpdate } from '@gefinc/core-models';
import { Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';

/**
 * Caixinhas: dinheiro guardado dentro de uma conta bancária ou de dinheiro. Guardar e resgatar são
 * transferências (`TransfersApi`) com `toBoxId`/`fromBoxId`; aqui só se cria, edita e exclui a caixinha.
 */
@Injectable({ providedIn: 'root' })
export class SavingsBoxesApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  list(includeInactive = false): Observable<SavingsBox[]> {
    const params = includeInactive ? new HttpParams().set('includeInactive', true) : undefined;
    return this.http.get<SavingsBox[]>(`${this.base}/savings-boxes`, { params });
  }

  create(input: SavingsBoxInput): Observable<SavingsBox> {
    return this.http.post<SavingsBox>(`${this.base}/savings-boxes`, input);
  }

  update(id: number, body: SavingsBoxUpdate): Observable<SavingsBox> {
    return this.http.put<SavingsBox>(`${this.base}/savings-boxes/${id}`, body);
  }

  /** Só com a caixinha vazia; com histórico ela é arquivada pelo servidor. */
  remove(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/savings-boxes/${id}`);
  }
}
