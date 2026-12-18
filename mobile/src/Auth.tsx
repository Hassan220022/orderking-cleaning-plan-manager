import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { api, failure } from './api';
import type { Session } from './domain';
import {
  Box,
  Button,
  Copy,
  Field,
  Glyph,
  Notice,
  layout,
  usePalette,
} from './ui';
type Mode = 'login' | 'register' | 'forgot' | 'reset';
export function Auth({
  onAuth,
  notice,
}: {
  onAuth: (s: Session) => Promise<void>;
  notice?: string;
}) {
  const p = usePalette();
  const [mode, setMode] = useState<Mode>('login');
  const active = mode;
  const [email, setEmail] = useState(''),
    [name, setName] = useState(''),
    [password, setPassword] = useState(''),
    [code, setCode] = useState('');
  const [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const title = {
    login: 'Welcome back',
    register: 'Create staff account',
    forgot: 'Reset your password',
    reset: 'Choose a new password',
  }[active];
  const subtitle = {
    login: 'Sign in to see assigned rooms and confirm cleanings.',
    register: 'New accounts are assigned the cleaning staff role.',
    forgot: 'If the address is registered, we’ll send a recovery code.',
    reset: 'Enter the code from your email and a new password.',
  }[active];
  function switchTo(next: Mode) {
    setMode(next);
    setPassword('');
    setCode('');
    setError('');
    setMessage('');
  }
  async function submit() {
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError('Enter a valid email address.');
      return;
    }
    if (active === 'reset' && !/^[0-9]{6,10}$/.test(code.trim())) {
      setError('Enter the 6–10 digit code from your email.');
      return;
    }
    if (active === 'register' && name.trim().length < 2) {
      setError('Enter your full name.');
      return;
    }
    if (active !== 'forgot' && password.length < (active === 'login' ? 1 : 8)) {
      setError(
        active === 'login'
          ? 'Enter your password.'
          : 'Use at least 8 characters.',
      );
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (active === 'forgot') {
        await api.forgot(address);
        switchTo('reset');
        setMessage(
          'If your account can receive email, a reset code is on its way.',
        );
      } else if (active === 'reset') {
        await api.reset(address, code.trim(), password);
        switchTo('login');
        setMessage('Password updated. Sign in with the new password.');
      } else {
        const session =
          active === 'register'
            ? await api.register(name.trim(), address, password)
            : await api.signIn(address, password);
        if (session?.profile.role === 'admin')
          setError(
            'This is the staff app. Sign in as cleaning staff or use the admin dashboard.',
          );
        else if (session) await onAuth(session);
        else if (active === 'register') {
          switchTo('login');
          setMessage(
            'Account created. Confirm your email if prompted, then sign in.',
          );
        } else setError('The server did not return a valid session.');
      }
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingVertical: 27,
          paddingHorizontal: 18,
          gap: 20,
          flexGrow: 1,
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            backgroundColor: '#113f36',
            borderRadius: 22,
            padding: 23,
            gap: 10,
          }}
        >
          <View style={[layout.iconBox, { backgroundColor: p.accent }]}>
            <Glyph name="scan-outline" color={p.accentInk} />
          </View>
          <Copy kind="eyebrow" color={p.accent}>
            OrderKing • Staff workspace
          </Copy>
          <Copy kind="hero" color="#f5fff6">
            Cleaning Plan{'\n'}Manager
          </Copy>
          <Copy kind="muted" color="#d9ebe3">
            See your rooms, scan at the door, and keep a reliable proof trail.
          </Copy>
        </View>
        <Box style={{ padding: 17, gap: 13 }}>
          <Copy kind="title">{title}</Copy>
          <Copy kind="muted">{subtitle}</Copy>
          {notice && active === 'login' ? <Notice message={notice} /> : null}
          {active === 'register' ? (
            <Field
              label="Full name"
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
              textContentType="name"
              autoComplete="name"
            />
          ) : null}
          <Field
            label="Email address"
            testID="staff-email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            textContentType="emailAddress"
            autoComplete="email"
            placeholder="you@example.com"
          />
          {active === 'reset' ? (
            <Field
              label="Recovery code"
              testID="staff-recovery-code"
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
              maxLength={10}
            />
          ) : null}
          {active !== 'forgot' ? (
            <Field
              label={active === 'reset' ? 'New password' : 'Password'}
              testID="staff-password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              textContentType={active === 'login' ? 'password' : 'newPassword'}
              autoComplete={
                active === 'login' ? 'current-password' : 'new-password'
              }
              onSubmitEditing={() => {
                void submit();
              }}
            />
          ) : null}
          {error ? <Notice message={error} tone="bad" /> : null}
          {message ? <Notice message={message} tone="good" /> : null}
          <Button
            testID="staff-login"
            label={
              {
                login: 'Sign in',
                register: 'Create account',
                forgot: 'Send reset code',
                reset: 'Update password',
              }[active]
            }
            icon={active === 'login' ? 'log-in-outline' : undefined}
            busy={busy}
            onPress={() => {
              void submit();
            }}
          />
          {active === 'login' ? (
            <View style={layout.row}>
              <View style={{ flex: 1 }}>
                <Button
                  label="Register"
                  mode="light"
                  onPress={() => switchTo('register')}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  label="Forgot password"
                  mode="light"
                  onPress={() => switchTo('forgot')}
                />
              </View>
            </View>
          ) : (
            <>
              {active === 'forgot' ? (
                <Button
                  label="I already have a recovery code"
                  mode="light"
                  onPress={() => switchTo('reset')}
                />
              ) : null}
              <Button
                label="Back to sign in"
                mode="light"
                onPress={() => switchTo('login')}
              />
            </>
          )}
        </Box>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
