// Executado antes do genieacs-cwmp: na primeira instalação grava no MongoDB a
// credencial que os equipamentos (CPEs) usam para falar com o ACS ("cwmp.auth").
// Usa o driver MongoDB que já vem como dependência do GenieACS.
'use strict';

const path = require('path');
const { execSync } = require('child_process');

const globalRoot = execSync('npm root -g').toString().trim();
const { MongoClient } = require(
  require.resolve('mongodb', { paths: [path.join(globalRoot, 'genieacs')] }),
);

const url = process.env.GENIEACS_MONGODB_CONNECTION_URL;
const username = process.env.ACS_AUTH_USERNAME || '';
const password = process.env.ACS_AUTH_PASSWORD || '';

async function main() {
  if (!url) throw new Error('GENIEACS_MONGODB_CONNECTION_URL não definido');
  const client = await MongoClient.connect(url);
  try {
    const config = client.db().collection('config');
    if (username && password) {
      // JSON.stringify gera string com aspas duplas e escapes, formato aceito
      // pelas expressões do GenieACS.
      const value = `AUTH(${JSON.stringify(username)}, ${JSON.stringify(password)})`;
      // Só na primeira instalação: depois disso a credencial é gerenciada pelo
      // sistema (Configurações → Credenciais TR-069) e não pode ser sobrescrita
      // pelo .env a cada reinício.
      const res = await config.updateOne({ _id: 'cwmp.auth' }, { $setOnInsert: { value } }, { upsert: true });
      console.log(res.upsertedCount
        ? `[bootstrap] Autenticação CWMP inicial criada para o usuário "${username}"`
        : '[bootstrap] Autenticação CWMP já configurada (gerenciada pelo sistema)');
    } else if (!(await config.findOne({ _id: 'cwmp.auth' }))) {
      console.warn('[bootstrap] ATENÇÃO: nenhuma credencial CWMP definida — configure em Configurações → Credenciais TR-069');
    }
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('[bootstrap] Falha:', err.message);
  process.exit(1);
});
