import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';

import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-email-import',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './email-import.html',
  styleUrl: './email-import.css'
})
export class EmailImportComponent {

  copiedKey = signal<string | null>(null);

  readonly script = `const FIREBASE_API_KEY = 'AIzaSyDYGKatK_Xho4sEGjdFm5J1PMrCtDQqkGY';
const FIREBASE_PROJECT_ID = 'expensive-59992';
const LABEL_NAME = 'ExpenseTrackerProcessed';

const DEBIT_SEARCH = 'from:alerts@hdfcbank.bank.in "is debited from your account"';
const CREDIT_SEARCH = 'from:alerts@hdfcbank.bank.in "has been successfully credited"';

// Matches "Rs.540.00 is debited from your account ending 7760 towards
// VPA qr.haoming@sib (HAOMING) on 08-08-26." — tune this if your bank's
// wording differs from the sample.
function parseDebit(body) {
  const amountMatch = body.match(/Rs\\.?\\s*([\\d,]+\\.\\d{2})\\s+is debited/i);
  const merchantMatch = body.match(/\\(([^)]+)\\)/);
  const dateMatch = body.match(/on (\\d{2})-(\\d{2})-(\\d{2})/);

  if (!amountMatch || !dateMatch) return null;

  const amount = parseFloat(amountMatch[1].replace(/,/g, ''));
  const merchant = merchantMatch ? merchantMatch[1] : 'Bank Transaction';
  const [, day, month, year] = dateMatch;
  const date = \`20\${year}-\${month}-\${day}\`;

  return { title: merchant, amount, date, category: guessCategory(merchant) };
}

// Matches:
// "...Rs.120.00 has been successfully credited to your HDFC Bank account..."
// "Date: 13-08-26"
// "Sender: JEENA J (VPA: jeenahari994@oksbi)"
function parseCredit(body) {
  const amountMatch = body.match(/Rs\\.?\\s*([\\d,]+\\.\\d{2})\\s+has been successfully credited/i);
  const dateMatch = body.match(/Date:\\s*(\\d{2})-(\\d{2})-(\\d{2})/);
  const senderMatch = body.match(/Sender:\\s*([^(]+)\\(/);

  if (!amountMatch || !dateMatch) return null;

  const amount = parseFloat(amountMatch[1].replace(/,/g, ''));
  const sender = senderMatch ? senderMatch[1].trim() : 'Unknown';
  const [, day, month, year] = dateMatch;
  const yearMonth = \`20\${year}-\${month}\`;

  return { amount, month: yearMonth, note: \`Received from \${sender}\` };
}

// Simple keyword rules against the app's existing category list. Falls back
// to "Other" — easy to fix by hand in the app when a guess is wrong.
const CATEGORY_RULES = [
  { category: 'Food', keywords: ['swiggy', 'zomato', 'restaurant', 'cafe', 'food', 'dominos', 'pizza', 'mcdonald', 'kfc', 'hotel'] },
  { category: 'Petrol', keywords: ['petrol', 'fuel', 'diesel', 'hpcl', 'iocl', 'bharat petroleum', 'shell', 'indian oil'] },
  { category: 'Transport', keywords: ['uber', 'ola', 'metro', 'taxi', 'cab', 'rapido'] },
  { category: 'Shopping', keywords: ['amazon', 'flipkart', 'myntra', 'ajio', 'mall', 'store', 'mart'] },
  { category: 'Medical', keywords: ['pharmacy', 'medical', 'hospital', 'clinic', 'apollo', 'medplus', 'chemist'] },
  { category: 'Entertainment', keywords: ['netflix', 'spotify', 'hotstar', 'prime video', 'bookmyshow', 'pvr', 'inox'] },
  { category: 'Utilities', keywords: ['electricity', 'water bill', 'recharge', 'broadband', 'airtel', 'jio', 'vodafone', 'wifi'] },
  { category: 'Education', keywords: ['fees', 'tuition', 'course', 'udemy', 'coursera', 'school', 'college'] },
  { category: 'Travel', keywords: ['irctc', 'makemytrip', 'goibibo', 'oyo', 'airbnb', 'flight', 'railway'] }
];

function guessCategory(merchantText) {
  const text = merchantText.toLowerCase();
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some(keyword => text.includes(keyword))) {
      return rule.category;
    }
  }
  return 'Other';
}

function processTransactionEmails() {
  // The lock stops two overlapping runs from processing the same unlabeled
  // thread at once — but it's not what actually prevents duplicates. The
  // real guard is that createFirestoreDoc() below uses each Gmail message's
  // own id as the Firestore document id, and creates rather than overwrites.
  // That makes reprocessing a message a no-op (Firestore just rejects the
  // second create) no matter *why* it got reprocessed — overlapping runs,
  // a thread that failed to get labeled after a partial error, or you
  // re-running this function by hand. The lock just avoids wasted API calls.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;

  try {

    const label = GmailApp.getUserLabelByName(LABEL_NAME) || GmailApp.createLabel(LABEL_NAME);
    const idToken = getFirebaseIdToken();

    const debitThreads = GmailApp.search(DEBIT_SEARCH + ' -label:' + LABEL_NAME);
    debitThreads.forEach(thread => {
      thread.getMessages().forEach(message => {
        const parsed = parseDebit(message.getPlainBody());
        if (parsed) {
          createFirestoreDoc(idToken, 'transactions', 'email-' + message.getId(), {
            title: parsed.title,
            category: parsed.category,
            amount: parsed.amount,
            date: parsed.date,
            notes: 'Auto-imported from email',
            source: 'email-auto'
          });
        }
      });
      thread.addLabel(label);
    });

    const creditThreads = GmailApp.search(CREDIT_SEARCH + ' -label:' + LABEL_NAME);
    creditThreads.forEach(thread => {
      thread.getMessages().forEach(message => {
        const parsed = parseCredit(message.getPlainBody());
        if (parsed) {
          createFirestoreDoc(idToken, 'income', 'email-' + message.getId(), {
            amount: parsed.amount,
            month: parsed.month,
            note: parsed.note
          });
        }
      });
      thread.addLabel(label);
    });

  } finally {
    lock.releaseLock();
  }
}

function getFirebaseIdToken() {
  const refreshToken = PropertiesService.getScriptProperties().getProperty('FIREBASE_REFRESH_TOKEN');
  const response = UrlFetchApp.fetch(
    \`https://securetoken.googleapis.com/v1/token?key=\${FIREBASE_API_KEY}\`,
    {
      method: 'post',
      contentType: 'application/x-www-form-urlencoded',
      payload: \`grant_type=refresh_token&refresh_token=\${refreshToken}\`
    }
  );
  return JSON.parse(response.getContentText()).id_token;
}

function createFirestoreDoc(idToken, collectionName, docId, fields) {
  const uid = PropertiesService.getScriptProperties().getProperty('FIREBASE_UID');
  // documentId= assigns our own id instead of letting Firestore generate one,
  // and a create request never overwrites — a repeat call with the same id
  // (the same Gmail message, reprocessed for whatever reason) gets rejected
  // with 409 ALREADY_EXISTS instead of creating a second entry.
  const url = \`https://firestore.googleapis.com/v1/projects/\${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/\${uid}/\${collectionName}?documentId=\${encodeURIComponent(docId)}\`;

  const payload = {
    fields: Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        typeof value === 'number' ? { doubleValue: value } : { stringValue: value }
      ])
    )
  };

  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: \`Bearer \${idToken}\` },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const status = response.getResponseCode();
  if (status >= 300 && status !== 409) {
    // A genuine failure (bad token, quota, etc.) — surface it so it isn't
    // silently swallowed, and so the thread is left unlabeled and retried.
    throw new Error(\`Firestore write failed (\${status}): \${response.getContentText()}\`);
  }
}

// Run this manually from the Apps Script editor whenever you want to
// (re)schedule the recurring check — it clears any existing trigger for this
// function first, so running it again is always safe and never creates
// duplicates.
function createTrigger() {
  ScriptApp.getProjectTriggers().forEach(trigger => {
    if (trigger.getHandlerFunction() === 'processTransactionEmails') {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger('processTransactionEmails')
    .timeBased()
    .everyMinutes(1)
    .create();
}`;

  constructor(
    public authService: AuthService,
    private router: Router
  ) {}

  curlCommand(email?: string | null): string {
    const emailValue = email ?? 'YOUR_EMAIL';
    return `curl -X POST "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=AIzaSyDYGKatK_Xho4sEGjdFm5J1PMrCtDQqkGY" \\
  -H "Content-Type: application/json" \\
  -d '{"email":"${emailValue}","password":"YOUR_PASSWORD","returnSecureToken":true}'`;
  }

  copy(text: string, key: string) {
    navigator.clipboard.writeText(text);
    this.copiedKey.set(key);
    setTimeout(() => {
      if (this.copiedKey() === key) this.copiedKey.set(null);
    }, 1500);
  }

  goBack() {
    this.router.navigate(['/settings']);
  }

}
