import React, { useState } from 'react';
import {
  View, Text, TextInput, Pressable, ActivityIndicator, KeyboardAvoidingView,
  ScrollView, Platform, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { Banner } from '../../components/Common';
import { authApi } from '../../services/apiClient';

const DEMO_ADMIN_EMAIL = 'admin@sharp.demo';
const DEMO_ADMIN_PASS = 'Admin@123';

export function LoginScreen({ onSignedIn, notice, isOffline }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function fillDemoAdmin() {
    setEmail(DEMO_ADMIN_EMAIL);
    setPassword(DEMO_ADMIN_PASS);
    setFieldError('');
    setAuthError('');
  }

  async function handleSignIn() {
    setFieldError('');
    setAuthError('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setFieldError('Enter a valid email address.');
      return;
    }
    if (!password) {
      setFieldError('Enter your password.');
      return;
    }
    if (isOffline) {
      setAuthError('You appear to be offline. First sign-in requires an internet connection.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await authApi.login(trimmedEmail, password);
      await onSignedIn(response.data);
    } catch (error) {
      if (error.kind === 'network' || error.kind === 'timeout') {
        setAuthError(error.message);
      } else if (error.kind === 'auth' || error.kind === 'forbidden' || error.kind === 'validation') {
        setAuthError(error.message);
      } else {
        setAuthError('Could not sign in right now. Try again shortly.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brandBlock}>
          <Text style={styles.brandMark}>SHARP</Text>
          <Text style={styles.brandSub}>Digital Product Catalogue</Text>
          <Text style={styles.title}>Sign in</Text>
          <Text style={styles.subtitle}>
            Sign in with your Sharp salesperson or administrator account. Your assigned country and role are loaded from the server.
          </Text>
        </View>

        {isOffline && (
          <Banner
            tone="warning"
            title="Offline"
            message="Connect to the network to sign in. Previously authenticated salespersons can continue offline until their session expires."
          />
        )}

        {!!notice && !authError && (
          <Banner tone="info" title="Session update" message={notice} />
        )}

        {!!authError && (
          <Banner tone="error" title="Sign-in failed" message={authError} />
        )}

        <View style={styles.card}>
          <Text style={styles.label}>Email</Text>
          <TextInput
            value={email}
            onChangeText={(text) => { setEmail(text); if (fieldError) setFieldError(''); }}
            placeholder="name@sharp.demo"
            placeholderTextColor={COLORS.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="emailAddress"
            autoComplete="email"
            editable={!submitting}
            returnKeyType="next"
            accessibilityLabel="Email address"
            style={styles.input}
          />

          <View style={styles.passwordHeader}>
            <Text style={styles.label}>Password</Text>
            <Pressable
              onPress={() => setShowPassword((prev) => !prev)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
            >
              <Text style={styles.toggleText}>{showPassword ? 'Hide' : 'Show'}</Text>
            </Pressable>
          </View>
          <TextInput
            value={password}
            onChangeText={(text) => { setPassword(text); if (fieldError) setFieldError(''); }}
            placeholder="Enter password"
            placeholderTextColor={COLORS.textMuted}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="password"
            autoComplete="password"
            editable={!submitting}
            returnKeyType="done"
            onSubmitEditing={handleSignIn}
            accessibilityLabel="Password"
            style={styles.input}
          />

          {!!fieldError && (
            <Text style={styles.fieldError} accessibilityRole="alert">{fieldError}</Text>
          )}

          <Pressable
            onPress={handleSignIn}
            disabled={submitting}
            accessibilityRole="button"
            accessibilityLabel="Sign in"
            accessibilityState={{ disabled: submitting, busy: submitting }}
            style={({ pressed }) => [
              styles.primaryBtn,
              submitting && styles.disabledBtn,
              pressed && !submitting && styles.pressed,
            ]}
          >
            {submitting ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.primaryBtnText}>Sign in</Text>
            )}
          </Pressable>

          <View style={styles.demoWrap}>
            <Pressable
              onPress={fillDemoAdmin}
              disabled={submitting}
              accessibilityRole="button"
              accessibilityLabel="Fill demo admin credentials"
              style={({ pressed }) => [styles.demoBtn, pressed && styles.pressed]}
            >
              <Text style={styles.demoBtnText}>Demo Admin Login</Text>
            </Pressable>
            <Text style={styles.demoHint}>
              Fills demo administrator credentials for the POC, then tap Sign in.
            </Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bg },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.xxl,
  },
  brandBlock: { marginBottom: SPACING.xl },
  brandMark: { fontSize: 22, fontWeight: '900', letterSpacing: 3, color: COLORS.accent },
  brandSub: { fontSize: 13, fontWeight: '600', color: COLORS.textSecondary, marginTop: 2 },
  title: { fontSize: 28, fontWeight: '800', color: COLORS.text, marginTop: SPACING.md },
  subtitle: { fontSize: 14, color: COLORS.textSecondary, marginTop: 6, lineHeight: 20 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.xl,
  },
  label: { fontSize: 13, fontWeight: '600', color: COLORS.text, marginBottom: 6 },
  passwordHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: SPACING.md,
    marginBottom: 6,
  },
  toggleText: { fontSize: 13, fontWeight: '600', color: COLORS.accent },
  input: {
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: COLORS.text,
    backgroundColor: COLORS.surfaceAlt,
  },
  fieldError: { marginTop: SPACING.sm, fontSize: 13, color: COLORS.danger, fontWeight: '500' },
  primaryBtn: {
    marginTop: SPACING.xl,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: { opacity: 0.7 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  demoWrap: {
    marginTop: SPACING.lg,
    paddingTop: SPACING.lg,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    alignItems: 'center',
  },
  demoBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surfaceAlt,
    minHeight: 38,
    justifyContent: 'center',
  },
  demoBtnText: { fontSize: 13, fontWeight: '600', color: COLORS.text },
  demoHint: { fontSize: 11, color: COLORS.textMuted, textAlign: 'center', marginTop: 8, lineHeight: 16 },
  pressed: { opacity: 0.75 },
});
