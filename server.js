const express = require('express');
const cors = require('cors');
const { 
    Connection, 
    PublicKey, 
    Transaction, 
    SystemProgram,
    LAMPORTS_PER_SOL,
    clusterApiUrl
} = require('@solana/web3.js');

const app = express();
const PORT = process.env.PORT || 3000;

// **********************************************
// CONFIGURĂRI PRESALE - SCHIMBĂ DACĂ ESTE NECESAR
// **********************************************
const PRESALE_WALLET = '3R75LSoq5qiXJDTvSNwF4SSr6hYxgKXrMXxgDefA53Dv';
const SYNDICA_RPC_URL = 'https://solana-mainnet.api.syndica.io/api-key/4HDnNaXBv7EgG8gj8LxjoJgPZYP59bAemDzLLReGm13mo4iUYnsbsbp3roqgKB3gnTY7Fh3cNNhZBguJz5f66kYMTUezV1fWsWB';

// Configurare limite presale
const MIN_SOL_AMOUNT = 0.1;
const MAX_SOL_AMOUNT = 20;

// **********************************************
// MIDDLEWARE
// **********************************************
app.use(cors({
    origin: '*', // Pentru development - în producție specifică domeniul tău
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json());

// Logging middleware
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
});

// **********************************************
// CONEXIUNE SOLANA
// **********************************************
const connection = new Connection(SYNDICA_RPC_URL, 'confirmed');

// Testează conexiunea la startup
async function testConnection() {
    try {
        const version = await connection.getVersion();
        console.log('✅ Conexiune Solana RPC reușită:', version);
        
        // Verifică dacă wallet-ul presale este valid
        const presalePublicKey = new PublicKey(PRESALE_WALLET);
        const balance = await connection.getBalance(presalePublicKey);
        console.log(`✅ Wallet presale valid. Balance: ${balance / LAMPORTS_PER_SOL} SOL`);
    } catch (error) {
        console.error('❌ Eroare conexiune Solana:', error.message);
    }
}

// **********************************************
// ROUTES
// **********************************************

// Health check
app.get('/api/health', (req, res) => {
    res.json({
        status: 'OK',
        message: 'Backend presale Solana funcționează',
        timestamp: new Date().toISOString(),
        wallet: PRESALE_WALLET
    });
});

// Endpoint principal pentru construirea tranzacției de cumpărare
app.post('/api/build-buy-tx', async (req, res) => {
    try {
        const { walletAddress, solAmount } = req.body;

        // **********************************************
        // VALIDĂRI INPUT
        // **********************************************
        if (!walletAddress) {
            return res.status(400).json({
                error: 'Adresa wallet-ului este necesară'
            });
        }

        if (!solAmount || typeof solAmount !== 'number') {
            return res.status(400).json({
                error: 'Cantitatea SOL este necesară și trebuie să fie un număr'
            });
        }

        if (solAmount < MIN_SOL_AMOUNT || solAmount > MAX_SOL_AMOUNT) {
            return res.status(400).json({
                error: `Cantitatea SOL trebuie să fie între ${MIN_SOL_AMOUNT} și ${MAX_SOL_AMOUNT}`
            });
        }

        // **********************************************
        // VALIDARE ADRESE WALLET
        // **********************************************
        let fromPublicKey, toPublicKey;
        
        try {
            fromPublicKey = new PublicKey(walletAddress);
            toPublicKey = new PublicKey(PRESALE_WALLET);
        } catch (error) {
            return res.status(400).json({
                error: 'Adresa wallet-ului nu este validă'
            });
        }

        // **********************************************
        // VERIFICARE BALANCE SUFICIENT
        // **********************************************
        try {
            const balance = await connection.getBalance(fromPublicKey);
            const requiredLamports = solAmount * LAMPORTS_PER_SOL;
            const feeEstimate = 5000; // ~0.000005 SOL pentru taxe
            
            if (balance < (requiredLamports + feeEstimate)) {
                return res.status(400).json({
                    error: `Balance insuficient. Ai ${balance / LAMPORTS_PER_SOL} SOL, dar ai nevoie de ${(requiredLamports + feeEstimate) / LAMPORTS_PER_SOL} SOL (inclusiv taxe)`
                });
            }
        } catch (error) {
            console.error('Eroare verificare balance:', error);
            return res.status(500).json({
                error: 'Nu s-a putut verifica balance-ul wallet-ului'
            });
        }

        // **********************************************
        // CONSTRUIRE TRANZACȚIE
        // **********************************************
        try {
            const lamportsToSend = Math.floor(solAmount * LAMPORTS_PER_SOL);
            
            // Creează instrucțiunea de transfer
            const transferInstruction = SystemProgram.transfer({
                fromPubkey: fromPublicKey,
                toPubkey: toPublicKey,
                lamports: lamportsToSend,
            });

            // Creează tranzacția
            const transaction = new Transaction().add(transferInstruction);

            // Obține ultimul blockhash pentru tranzacție
            const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
            
            transaction.recentBlockhash = blockhash;
            transaction.feePayer = fromPublicKey;

            // Serializează tranzacția în format Base64
            const serializedTransaction = transaction.serialize({
                requireAllSignatures: false, // Nu trebuie toate semnăturile acum
                verifySignatures: false,     // Nu verifica semnăturile
            });

            const transactionBase64 = serializedTransaction.toString('base64');

            console.log(`✅ Tranzacție construită pentru ${walletAddress}: ${solAmount} SOL`);

            // **********************************************
            // RĂSPUNS SUCCES
            // **********************************************
            res.json({
                tx: transactionBase64,
                meta: {
                    amount: solAmount,
                    amountLamports: lamportsToSend,
                    from: walletAddress,
                    to: PRESALE_WALLET,
                    blockhash: blockhash,
                    lastValidBlockHeight: lastValidBlockHeight
                }
            });

        } catch (error) {
            console.error('Eroare construire tranzacție:', error);
            res.status(500).json({
                error: 'Eroare la construirea tranzacției'
            });
        }

    } catch (error) {
        console.error('Eroare generală în /api/build-buy-tx:', error);
        res.status(500).json({
            error: 'Eroare internă a serverului'
        });
    }
});

// Endpoint pentru verificarea statusului unei tranzacții (bonus)
app.get('/api/tx-status/:signature', async (req, res) => {
    try {
        const { signature } = req.params;
        
        const status = await connection.getSignatureStatus(signature);
        
        res.json({
            signature,
            status: status.value,
            confirmed: status.value?.confirmationStatus === 'confirmed' || status.value?.confirmationStatus === 'finalized'
        });
    } catch (error) {
        console.error('Eroare verificare status tranzacție:', error);
        res.status(500).json({
            error: 'Nu s-a putut verifica statusul tranzacției'
        });
    }
});

// Endpoint pentru statistici presale (bonus)
app.get('/api/presale-stats', async (req, res) => {
    try {
        const presaleBalance = await connection.getBalance(new PublicKey(PRESALE_WALLET));
        
        res.json({
            presaleWallet: PRESALE_WALLET,
            currentBalance: presaleBalance / LAMPORTS_PER_SOL,
            minPurchase: MIN_SOL_AMOUNT,
            maxPurchase: MAX_SOL_AMOUNT,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('Eroare obținere statistici:', error);
        res.status(500).json({
            error: 'Nu s-au putut obține statisticile presale'
        });
    }
});

// **********************************************
// ERROR HANDLERS
// **********************************************

// 404 handler
app.use('*', (req, res) => {
    res.status(404).json({
        error: 'Endpoint-ul nu a fost găsit',
        availableEndpoints: [
            'GET /api/health',
            'POST /api/build-buy-tx',
            'GET /api/tx-status/:signature',
            'GET /api/presale-stats'
        ]
    });
});

// Global error handler
app.use((error, req, res, next) => {
    console.error('Eroare globală:', error);
    res.status(500).json({
        error: 'Eroare internă a serverului',
        message: process.env.NODE_ENV === 'development' ? error.message : 'Ceva nu a mers bine'
    });
});

// **********************************************
// START SERVER
// **********************************************
app.listen(PORT, async () => {
    console.log(`
🚀 Backend Solana Presale pornit pe portul ${PORT}
📡 RPC: ${SYNDICA_RPC_URL.substring(0, 50)}...
💼 Wallet presale: ${PRESALE_WALLET}
💰 Limite: ${MIN_SOL_AMOUNT} - ${MAX_SOL_AMOUNT} SOL

Endpoints disponibile:
• GET  /api/health          - Health check
• POST /api/build-buy-tx    - Construiește tranzacția de cumpărare
• GET  /api/tx-status/:sig  - Verifică statusul tranzacției
• GET  /api/presale-stats   - Statistici presale
    `);
    
    // Testează conexiunea la startup
    await testConnection();
});

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('💤 Backend se închide...');
    process.exit(0);
});

process.on('SIGINT', () => {
    console.log('💤 Backend oprit manual');
    process.exit(0);
});