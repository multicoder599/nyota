const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const axios = require('axios');
const TelegramBot = require('node-telegram-bot-api');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3050;

// ==================== TELEGRAM CONFIG ====================
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';

async function sendTelegramNotification(message) {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
        console.log('⚠️ Telegram not configured. Skipping notification.');
        return;
    }
    try {
        if (bot) {
            await bot.sendMessage(TELEGRAM_CHAT_ID, message, { parse_mode: 'HTML', disable_web_page_preview: true });
        } else {
            await axios.post(
                `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
                {
                    chat_id: TELEGRAM_CHAT_ID,
                    text: message,
                    parse_mode: 'HTML',
                    disable_web_page_preview: true
                },
                { timeout: 10000 }
            );
        }
        console.log('✅ Telegram notification sent');
    } catch (err) {
        console.error('❌ Telegram send failed:', err.message);
    }
}


// ==================== TELEGRAM BOT COMMANDS ====================
const bot = TELEGRAM_BOT_TOKEN ? new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true }) : null;

if (bot) {
    console.log('[TELEGRAM] Bot polling started');

    bot.onText(/\/start/, (msg) => {
        bot.sendMessage(msg.chat.id,
            'Welcome to NYOTA Fund Admin Bot!\n\n' +
            'Commands:\n' +
            '/admin — Daily totals\n' +
            '/payments — Recent payments\n' +
            '/help — Show help'
        );
    });

    bot.onText(/\/help/, (msg) => {
        bot.sendMessage(msg.chat.id,
            'NYOTA Fund Bot Commands\n\n' +
            '/admin — Daily totals & statistics\n' +
            '/payments — Last 10 transactions\n' +
            '/help — Show this message\n\n' +
            'Payment notifications are sent automatically.'
        );
    });

    bot.onText(/\/admin/, (msg) => {
        const chatId = msg.chat.id;
        const today = getKenyaDateString();
        let crbCount = 0, crbTotal = 0;
        let netCount = 0, netTotal = 0;
        let disbCount = 0, disbTotal = 0;
        let altCount = 0, altTotal = 0;
        let total = 0, count = 0;

        for (const [ref, tx] of transactions) {
            if (tx.status === 'success' && tx.paidAt) {
                const txDate = getKenyaDateString(new Date(tx.paidAt));
                if (txDate === today) {
                    total += tx.amount;
                    count++;
                    const desc = (tx.description || '').toLowerCase();
                    if (desc.includes('crb')) {
                        crbCount++; crbTotal += tx.amount;
                    } else if (desc.includes('network')) {
                        netCount++; netTotal += tx.amount;
                    } else if (desc.includes('disbursement')) {
                        disbCount++; disbTotal += tx.amount;
                    } else if (desc.includes('alternative')) {
                        altCount++; altTotal += tx.amount;
                    }
                }
            }
        }

        const menu = `📊 <b>NYOTA ADMIN — Daily Totals</b>
📅 ${today}

━━━━━━━━━━━━━━━━━━━━

🔴 <b>CRB Fee (Ksh 280)</b>
   Count: ${crbCount}  |  Total: Ksh ${crbTotal.toLocaleString()}

🟢 <b>Network Fee (Ksh 328)</b>
   Count: ${netCount}  |  Total: Ksh ${netTotal.toLocaleString()}

💸 <b>Disbursement Fee (Ksh 700)</b>
   Count: ${disbCount}  |  Total: Ksh ${disbTotal.toLocaleString()}

🔄 <b>Alt. Channel Fee (Ksh 999)</b>
   Count: ${altCount}  |  Total: Ksh ${altTotal.toLocaleString()}

━━━━━━━━━━━━━━━━━━━━

📈 <b>Grand Total:</b> Ksh ${total.toLocaleString()}
👥 <b>Total Transactions:</b> ${count}

<i>Updated: ${new Date().toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi' })}</i>`;

        bot.sendMessage(chatId, menu, { parse_mode: 'HTML' });
    });

    bot.onText(/\/payments/, (msg) => {
        const chatId = msg.chat.id;
        const recent = Array.from(transactions.values())
            .filter(tx => tx.status === 'success')
            .sort((a, b) => (b.paidAt || 0) - (a.paidAt || 0))
            .slice(0, 10);

        if (recent.length === 0) {
            bot.sendMessage(chatId, 'No payments yet.');
            return;
        }

        let text = '💰 <b>Recent Payments</b>\n\n';
        recent.forEach((tx) => {
            const phone = tx.phone ? '0' + tx.phone.replace(/^254/, '') : 'N/A';
            text += `✅ <b>Ksh ${tx.amount.toLocaleString()}</b> — ${phone}\n`;
            text += `   ${tx.description || 'NYOTA Payment'}\n`;
            text += `   ${tx.paidAt ? new Date(tx.paidAt).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi' }) : 'N/A'}\n\n`;
        });
        bot.sendMessage(chatId, text, { parse_mode: 'HTML' });
    });
}

// ==================== CORS CONFIG ====================
const ALLOWED_ORIGINS = [
    'https://nyotafund.click',
    'https://www.nyotafund.click',
    'https://nyotafund.pages.dev',
    'http://localhost:3000',
    'http://localhost:5500',
    'http://127.0.0.1:5500'
];

const corsOptions = {
    origin: function (origin, callback) {
        if (!origin) return callback(null, true);
        if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
        console.warn('Blocked by CORS:', origin);
        return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
};

app.use(cors(corsOptions));
app.use(express.json());

// ==================== CONFIG ====================
const MEGAPAY_API_KEY = process.env.MEGAPAY_API_KEY || '';
const MEGAPAY_EMAIL = process.env.MEGAPAY_EMAIL || '';
const CALLBACK_URL = process.env.CALLBACK_URL || 'https://api.nyotafund.click/api/megapay/webhook';

// ==================== IN-MEMORY TRANSACTION STORE ====================
const transactions = new Map();

// Clean up old transactions every 10 minutes
setInterval(() => {
    const now = Date.now();
    for (const [ref, tx] of transactions) {
        if (now - tx.createdAt > 1000 * 60 * 30) { // 30 min expiry
            transactions.delete(ref);
        }
    }
}, 1000 * 60 * 10);

// ==================== HELPERS ====================
function normalizePhone(raw) {
    let p = raw.replace(/\D/g, '');
    if (p.startsWith('0')) p = '254' + p.slice(1);
    if (p.length === 9 && (p.startsWith('7') || p.startsWith('1'))) p = '254' + p;
    if (p.length === 10 && (p.startsWith('07') || p.startsWith('01'))) p = '254' + p.slice(1);
    if (!p.startsWith('254')) p = '254' + p;
    return p;
}

// Get Kenya date string (YYYY-MM-DD) for grouping
function getKenyaDateString(date = new Date()) {
    // Kenya is UTC+3
    const kenyaTime = new Date(date.getTime() + (3 * 60 * 60 * 1000));
    return kenyaTime.toISOString().split('T')[0];
}

// Calculate today's stats from successful transactions
function getTodayStats() {
    const today = getKenyaDateString();
    let total = 0;
    let count = 0;
    const payments = [];

    for (const [ref, tx] of transactions) {
        if (tx.status === 'success' && tx.paidAt) {
            const txDate = getKenyaDateString(new Date(tx.paidAt));
            if (txDate === today) {
                total += tx.amount;
                count++;
                payments.push({
                    ref: tx.ref,
                    amount: tx.amount,
                    phone: tx.phone,
                    receipt: tx.receipt,
                    description: tx.description,
                    paidAt: new Date(tx.paidAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })
                });
            }
        }
    }

    // Sort by newest first
    payments.sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt));

    return { total, count, payments, date: today };
}

// ==================== ROUTES ====================

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', provider: 'megapay', timestamp: new Date().toISOString() });
});

// ==========================================
// ADMIN DASHBOARD — HTML
// ==========================================
app.get('/admin', (req, res) => {
    const stats = getTodayStats();
    const allTimeTotal = Array.from(transactions.values())
        .filter(tx => tx.status === 'success')
        .reduce((sum, tx) => sum + tx.amount, 0);
    const allTimeCount = Array.from(transactions.values())
        .filter(tx => tx.status === 'success').length;

    const html = `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>NYOTA Fund — Admin</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0d1f0d; color: #fff; padding: 20px; }
        .container { max-width: 900px; margin: 0 auto; }
        h1 { color: #c9a84c; margin-bottom: 5px; font-size: 24px; }
        .subtitle { color: #888; font-size: 13px; margin-bottom: 25px; }
        .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 15px; margin-bottom: 25px; }
        .card { background: #1a2e1a; border: 1px solid #2a4a2a; border-radius: 12px; padding: 20px; }
        .card-label { font-size: 12px; color: #88aa88; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px; }
        .card-value { font-size: 28px; font-weight: 700; color: #c9a84c; }
        .card-sub { font-size: 12px; color: #888; margin-top: 5px; }
        .table-wrap { background: #1a2e1a; border: 1px solid #2a4a2a; border-radius: 12px; overflow: hidden; }
        .table-header { background: #142414; padding: 15px 20px; font-size: 14px; font-weight: 600; border-bottom: 1px solid #2a4a2a; display: flex; justify-content: space-between; align-items: center; }
        table { width: 100%; border-collapse: collapse; font-size: 13px; }
        th { text-align: left; padding: 12px 20px; color: #88aa88; font-weight: 500; border-bottom: 1px solid #2a4a2a; }
        td { padding: 12px 20px; border-bottom: 1px solid #1f331f; color: #ddd; }
        tr:last-child td { border-bottom: none; }
        .amount { color: #4ade80; font-weight: 600; }
        .badge { display: inline-block; padding: 3px 10px; border-radius: 20px; font-size: 11px; background: #0d5f2f; color: #fff; }
        .empty { text-align: center; padding: 40px; color: #666; font-size: 14px; }
        .refresh { background: #c9a84c; color: #0d1f0d; border: none; padding: 6px 14px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; }
        .refresh:hover { background: #d4b75a; }
        @media (max-width: 600px) { td, th { padding: 10px 12px; font-size: 12px; } .card-value { font-size: 22px; } }
    </style>
</head>
<body>
    <div class="container">
        <h1>🇰🇪 NYOTA Fund Admin</h1>
        <div class="subtitle">Server time: ${new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} (EAT)</div>

        <div class="cards">
            <div class="card">
                <div class="card-label">Today's Collection</div>
                <div class="card-value">Ksh ${stats.total.toLocaleString()}</div>
                <div class="card-sub">${stats.count} successful payments</div>
            </div>
            <div class="card">
                <div class="card-label">All-Time Collection</div>
                <div class="card-value">Ksh ${allTimeTotal.toLocaleString()}</div>
                <div class="card-sub">${allTimeCount} total payments</div>
            </div>
            <div class="card">
                <div class="card-label">Pending Transactions</div>
                <div class="card-value">${Array.from(transactions.values()).filter(tx => tx.status === 'pending').length}</div>
                <div class="card-sub">Currently in memory</div>
            </div>
        </div>

        <div class="table-wrap">
            <div class="table-header">
                <span>📋 Today's Payments (${stats.date})</span>
                <button class="refresh" onclick="location.reload()">Refresh</button>
            </div>
            ${stats.payments.length === 0 ? '<div class="empty">No payments received today yet.</div>' : `
            <table>
                <thead>
                    <tr>
                        <th>Time</th>
                        <th>Phone</th>
                        <th>Amount</th>
                        <th>Receipt</th>
                        <th>Description</th>
                    </tr>
                </thead>
                <tbody>
                    ${stats.payments.map(p => `
                    <tr>
                        <td>${p.paidAt}</td>
                        <td>0${p.phone.replace(/^254/, '')}</td>
                        <td class="amount">Ksh ${p.amount.toLocaleString()}</td>
                        <td><span class="badge">${p.receipt}</span></td>
                        <td>${p.description}</td>
                    </tr>
                    `).join('')}
                </tbody>
            </table>
            `}
        </div>
    </div>
</body>
</html>`;
    res.send(html);
});

// Admin API — JSON version (for programmatic access)
app.get('/api/admin/stats', (req, res) => {
    const stats = getTodayStats();
    const allTime = Array.from(transactions.values()).filter(tx => tx.status === 'success');
    res.json({
        today: {
            date: stats.date,
            total: stats.total,
            count: stats.count,
            payments: stats.payments
        },
        allTime: {
            total: allTime.reduce((sum, tx) => sum + tx.amount, 0),
            count: allTime.length
        },
        pending: Array.from(transactions.values()).filter(tx => tx.status === 'pending').length,
        serverTime: new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })
    });
});

// ==========================================
// PAYMENT: INITIATE STK PUSH (MegaPay)
// ==========================================
app.post('/api/payment/initiate', async (req, res) => {
    try {
        const { amount, phone_number, description, reference } = req.body;

        if (!amount || amount < 10) {
            return res.status(400).json({ success: false, message: 'Minimum amount is 10 KES.' });
        }
        if (!phone_number) {
            return res.status(400).json({ success: false, message: 'Phone number is required.' });
        }

        const formattedPhone = normalizePhone(phone_number);
        const ref = reference || "NYOTA" + Date.now();

        const payload = {
            api_key: MEGAPAY_API_KEY,
            email: MEGAPAY_EMAIL,
            amount: amount,
            msisdn: formattedPhone,
            callback_url: CALLBACK_URL,
            description: description || "NYOTA Fund Payment",
            reference: ref
        };

        console.log("📤 MegaPay STK Request:", payload);

        const mpResponse = await axios.post(
            'https://megapay.co.ke/backend/v1/initiatestk',
            payload,
            { timeout: 15000 }
        );

        console.log("📥 MegaPay STK Response:", mpResponse.data);

        // Store transaction as pending
        transactions.set(ref, {
            ref,
            amount,
            phone: formattedPhone,
            status: 'pending',
            description: description || "NYOTA Fund Payment",
            createdAt: Date.now(),
            megapayResponse: mpResponse.data
        });

        // ❌ REMOVED: No Telegram notification on STK sent
        // Only notify on actual successful payment

        res.status(200).json({
            success: true,
            message: "STK Push Sent! Check your phone.",
            reference: ref,
            provider: 'megapay',
            data: mpResponse.data
        });

    } catch (error) {
        console.error("Payment initiation error:", error.message);
        res.status(500).json({
            success: false,
            message: "Payment Gateway Error. Please try again."
        });
    }
});

// ==========================================
// CHECK PAYMENT STATUS (for frontend polling)
// ==========================================
app.get('/api/payment/status/:reference', (req, res) => {
    const ref = req.params.reference;
    const tx = transactions.get(ref);

    if (!tx) {
        return res.status(404).json({ success: false, status: 'not_found', message: 'Transaction not found' });
    }

    res.json({
        success: true,
        status: tx.status,
        reference: tx.ref,
        amount: tx.amount,
        receipt: tx.receipt || null,
        message: tx.status === 'success' ? 'Payment confirmed' : 'Awaiting confirmation'
    });
});

// ==========================================
// MEGAPAY WEBHOOK
// ==========================================
app.post('/api/megapay/webhook', async (req, res) => {
    res.status(200).send("OK");

    const data = req.body;
    console.log("🔔 MegaPay Webhook received:", JSON.stringify(data));

    try {
        var responseCode = data.ResponseCode;
        if (responseCode === undefined) responseCode = data.ResultCode;
        if (responseCode === undefined) responseCode = data.responseCode;
        if (responseCode === undefined) responseCode = data.resultCode;
        if (responseCode === undefined) responseCode = data.status;

        var isSuccess = responseCode == 0 || responseCode === "0" || responseCode === "Success" || responseCode === "success";

        if (!isSuccess) {
            console.log("⛔ Payment not successful. Code:", responseCode);
            const ref = data.reference || data.CheckoutRequestID;
            if (ref && transactions.has(ref)) {
                transactions.get(ref).status = 'failed';
            }
            
            // ❌ REMOVED: No Telegram notification on failed/cancelled payment
            return;
        }

        var amount = parseFloat(data.TransactionAmount || data.amount || data.Amount || data.transactionAmount);
        if (isNaN(amount) || amount <= 0) {
            console.error("❌ Invalid amount:", data);
            return;
        }

        var receipt = data.TransactionReceipt || data.MpesaReceiptNumber || data.receipt || data.transactionId || data.reference || ("MPESA-" + Date.now());
        var rawPhone = data.Msisdn || data.phone || data.PhoneNumber || data.msisdn || data.phoneNumber;

        if (!rawPhone) {
            console.error("❌ No phone in webhook");
            return;
        }

        rawPhone = rawPhone.toString();
        var phone0 = rawPhone.startsWith('254') ? '0' + rawPhone.substring(3) : rawPhone;

        const ref = data.reference || data.CheckoutRequestID;
        let tx = transactions.get(ref);

        if (!tx) {
            for (const [key, val] of transactions) {
                if (val.megapayResponse && val.megapayResponse.CheckoutRequestID === data.CheckoutRequestID) {
                    tx = val;
                    break;
                }
            }
        }

        if (tx) {
            tx.status = 'success';
            tx.receipt = receipt;
            tx.paidAt = Date.now();
            console.log("✅ Transaction marked success:", ref, "Receipt:", receipt);
            
            // ✅ ONLY notify Telegram on SUCCESS
            await sendTelegramNotification(
                `🟢 <b>PAYMENT RECEIVED ✅</b>

` +
                `💰 Amount: <b>Ksh ${amount.toLocaleString()}</b>
` +
                `📱 Phone: <code>${phone0}</code>
` +
                `📝 Description: ${tx.description || 'NYOTA Fund Payment'}`
            );
        } else {
            console.log("⚠️ Transaction not found in memory for ref:", ref);
            
            // Still notify Telegram even if transaction not found in memory
            await sendTelegramNotification(
                `🟢 <b>PAYMENT RECEIVED ✅</b>

` +
                `💰 Amount: <b>Ksh ${amount.toLocaleString()}</b>
` +
                `📱 Phone: <code>${phone0}</code>
` +
                `📝 Description: ${ref || 'NYOTA Fund Payment'}`
            );
        }

    } catch (err) {
        console.error("❌ Webhook Error:", err);
    }
});

// ==================== START ====================
app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🚀 NYOTA Fund Backend running on port ${PORT}`);
    console.log(`💳 MegaPay Webhook: ${CALLBACK_URL}`);
    console.log(`📱 Telegram Notifications: ${TELEGRAM_BOT_TOKEN ? 'ENABLED (SUCCESS ONLY)' : 'DISABLED'}`);
    console.log(`📊 Admin Dashboard: http://localhost:${PORT}/admin`);
    console.log(`🌐 CORS allowed for: ${ALLOWED_ORIGINS.join(', ')}\n`);
});