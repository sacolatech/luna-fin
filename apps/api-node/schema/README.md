# Estrutura base do banco

Arquivos `V*.sql`: a estrutura inicial do banco (tabelas, índices, regras), herdada do servidor Java do GEFINC
(Flyway). O banco de produção já tem tudo isso aplicado. Servem para montar um banco novo do zero (por exemplo,
para testes locais): rode estes em ordem numérica (V1, V2, ...) e depois os de `../migrations` em ordem.
