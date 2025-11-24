const express = require('express');
const bodyParser = require('body-parser');
require('dotenv').config();
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

const app = express();
app.use(bodyParser.json());
app.use(express.static('public'));

// ===================================================================
// ENDPOINT 1: Create Payment Intent
// ===================================================================
app.post('/create-payment-intent', async (req, res) => {
  const { amount, currency, payment_method_types } = req.body;
  
  console.log('[Payment Intent] Creating for:', amount, currency);

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      amount: amount,
      currency: currency || 'usd',
      payment_method_types: payment_method_types || ['card'],
      description: 'Demo Payment Widget Transaction'
    });

    res.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id
    });
  } catch (error) {
    console.error('[Payment Intent] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ===================================================================
// ENDPOINT 2: Confirm Payment
// ===================================================================
app.post('/confirm-payment', async (req, res) => {
  const { paymentIntentId, paymentMethodId } = req.body;
  
  console.log('[Confirm Payment] Payment Intent:', paymentIntentId);

  try {
    const paymentIntent = await stripe.paymentIntents.confirm(paymentIntentId, {
      payment_method: paymentMethodId
    });

    console.log('[Confirm Payment] Success:', paymentIntent.status);

    res.json({
      success: true,
      paymentIntentId: paymentIntent.id,
      status: paymentIntent.status,
      amount: paymentIntent.amount
    });

  } catch (error) {
    console.error('[Confirm Payment] Error:', error);
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});

// ===================================================================
// ENDPOINT 3: Create Subscription
// ===================================================================
app.post('/create-subscription', async (req, res) => {
  const { email, paymentMethodId, priceId } = req.body;
  
  console.log('[Subscription] Creating for:', email);
  console.log('[Subscription] Using Price ID:', priceId);

  try {
    const customer = await stripe.customers.create({
      email: email,
      payment_method: paymentMethodId,
      invoice_settings: {
        default_payment_method: paymentMethodId
      }
    });

    const subscription = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: priceId }],
      payment_settings: {
        payment_method_types: ['card'],
        save_default_payment_method: 'on_subscription'
      },
      expand: ['latest_invoice.payment_intent']
    });

    console.log('[Subscription] Created:', subscription.id);

    res.json({
      success: true,
      subscriptionId: subscription.id,
      customerId: customer.id,
      status: subscription.status
    });

  } catch (error) {
    console.error('[Subscription] Error:', error);
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});

// ===================================================================
// ENDPOINT 4: Get Price Details from Stripe
// ===================================================================
app.get('/get-price-details/:priceId', async (req, res) => {
  const { priceId } = req.params;
  
  console.log('[Price Details] Fetching for:', priceId);

  try {
    const price = await stripe.prices.retrieve(priceId, {
      expand: ['product']
    });

    const taxRate = 0.08;
    const amount = price.unit_amount / 100;
    const tax = amount * taxRate;
    const total = amount + tax;

    const priceDetails = {
      priceId: price.id,
      productName: price.product.name,
      amount: amount,
      currency: price.currency.toUpperCase(),
      tax: parseFloat(tax.toFixed(2)),
      total: parseFloat(total.toFixed(2)),
      interval: price.recurring?.interval || null,
      intervalCount: price.recurring?.interval_count || null,
      type: price.recurring ? 'recurring' : 'one_time'
    };

    console.log('[Price Details] Success:', priceDetails);
    res.json(priceDetails);

  } catch (error) {
    console.error('[Price Details] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ===================================================================
// ENDPOINT 5: Get Subscription Reconciliation Data (FIXED)
// ===================================================================
app.get('/reconciliation/subscription/:subscriptionId', async (req, res) => {
  const { subscriptionId } = req.params;
  console.log('[Subscription Reconciliation] Fetching data for:', subscriptionId);

  try {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ['latest_invoice.payment_intent', 'default_payment_method']
    });

    const invoice = subscription.latest_invoice;
    const paymentIntent = invoice?.payment_intent;
    const defaultPaymentMethod = subscription.default_payment_method;

    const reconciliationData = {
      subscriptionId: subscription.id,
      customerId: subscription.customer,
      status: subscription.status,
      created: new Date(subscription.created * 1000).toISOString(),
      currentPeriodStart: new Date(subscription.items.data[0].current_period_start * 1000).toISOString(),
      currentPeriodEnd: new Date(subscription.items.data[0].current_period_end * 1000).toISOString(),
      transactionId: paymentIntent?.id || 'pending',
      amount: invoice ? invoice.amount_paid / 100 : 0,
      currency: invoice?.currency || 'usd',
      interval: subscription.items.data[0]?.price.recurring?.interval,
      intervalCount: subscription.items.data[0]?.price.recurring?.interval_count,
      nextPaymentDate: new Date(subscription.items.data[0].current_period_end * 1000).toISOString(),
      fee: 0,
      net: 0,
      feeDetails: [],
      paymentMethod: null,
      last4: null,
      brand: null
    };

    if (defaultPaymentMethod && typeof defaultPaymentMethod === 'object') {
      console.log('[Subscription Reconciliation] Using default_payment_method');
      reconciliationData.paymentMethod = defaultPaymentMethod.type || 'card';
      
      if (defaultPaymentMethod.card) {
        reconciliationData.last4 = defaultPaymentMethod.card.last4;
        reconciliationData.brand = defaultPaymentMethod.card.brand;
      }
    }

    if (paymentIntent && paymentIntent.id) {
      try {
        const fullPaymentIntent = await stripe.paymentIntents.retrieve(paymentIntent.id, {
          expand: ['charges.data.balance_transaction', 'payment_method']
        });

        const charge = fullPaymentIntent.charges?.data[0];
        const balanceTransaction = charge?.balance_transaction;
        const paymentMethod = fullPaymentIntent.payment_method;

        if (!reconciliationData.last4) {
          if (paymentMethod && typeof paymentMethod === 'object') {
            console.log('[Subscription Reconciliation] Using payment_intent.payment_method');
            reconciliationData.paymentMethod = paymentMethod.type || 'card';
            
            if (paymentMethod.card) {
              reconciliationData.last4 = paymentMethod.card.last4;
              reconciliationData.brand = paymentMethod.card.brand;
            }
          }
          
          if (!reconciliationData.last4 && charge?.payment_method_details?.card) {
            console.log('[Subscription Reconciliation] Using charge.payment_method_details');
            reconciliationData.last4 = charge.payment_method_details.card.last4;
            reconciliationData.brand = charge.payment_method_details.card.brand;
            reconciliationData.paymentMethod = charge.payment_method_details.type;
          }
        }

        if (balanceTransaction) {
          reconciliationData.fee = balanceTransaction.fee / 100;
          reconciliationData.net = balanceTransaction.net / 100;
          reconciliationData.feeDetails = balanceTransaction.fee_details;
        }

      } catch (chargeError) {
        console.warn('[Subscription Reconciliation] Could not fetch charge details:', chargeError.message);
      }
    }

    console.log('[Subscription Reconciliation] Success:', reconciliationData);
    res.json(reconciliationData);

  } catch (error) {
    console.error('[Subscription Reconciliation] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ===================================================================
// ENDPOINT 6: Get One-Time Payment Reconciliation Data (FIXED)
// ===================================================================
app.get('/reconciliation/:transactionId', async (req, res) => {
  const { transactionId } = req.params;
  console.log('[Reconciliation] Fetching data for:', transactionId);

  try {
    const paymentIntent = await stripe.paymentIntents.retrieve(transactionId, {
      expand: ['charges.data.balance_transaction', 'payment_method']
    });

    const charge = paymentIntent.charges?.data[0];
    const balanceTransaction = charge?.balance_transaction;
    const paymentMethod = paymentIntent.payment_method;

    const reconciliationData = {
      transactionId: paymentIntent.id,
      amount: paymentIntent.amount / 100,
      currency: paymentIntent.currency,
      status: paymentIntent.status,
      created: new Date(paymentIntent.created * 1000).toISOString(),
      fee: balanceTransaction ? balanceTransaction.fee / 100 : 0,
      net: balanceTransaction ? balanceTransaction.net / 100 : 0,
      feeDetails: balanceTransaction ? balanceTransaction.fee_details : [],
      paymentMethod: null,
      last4: null,
      brand: null
    };

    if (paymentMethod && typeof paymentMethod === 'object') {
      reconciliationData.paymentMethod = paymentMethod.type || 'card';
      
      if (paymentMethod.card) {
        reconciliationData.last4 = paymentMethod.card.last4;
        reconciliationData.brand = paymentMethod.card.brand;
      }
    }
    
    if (!reconciliationData.last4 && charge?.payment_method_details?.card) {
      reconciliationData.last4 = charge.payment_method_details.card.last4;
      reconciliationData.brand = charge.payment_method_details.card.brand;
      reconciliationData.paymentMethod = charge.payment_method_details.type;
    }

    console.log('[Reconciliation] Success:', reconciliationData);
    res.json(reconciliationData);

  } catch (error) {
    console.error('[Reconciliation] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'healthy',
    timestamp: new Date().toISOString(),
    stripeMode: 'test'
  });
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('='.repeat(60));
  console.log('Apple Pay Widget POC (Stripe Payment Request API)');
  console.log('='.repeat(60));
  console.log(`✓ Server running on port ${PORT}`);
  console.log(`✓ Using Stripe Test Mode`);
  console.log(`✓ No Apple Developer account needed!`);
  console.log('='.repeat(60));
});