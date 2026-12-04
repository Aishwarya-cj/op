import React, { useState } from 'react';
import {
  View, Text, TextInput, Image, Pressable, ActivityIndicator, KeyboardAvoidingView,
  ScrollView, Platform, Alert, StyleSheet,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { COLORS, RADIUS } from '../../theme';
import { Banner, BrandWordmark } from '../../components/Common';
import { IdBadgeIcon, LockIcon, EyeIcon } from '../../components/Icons';
import { getProductImage } from '../../data/productImages';
import { getSafeAreaInsets } from '../../utils/safeArea';
import { authApi } from '../../services/apiClient';

export function LoginScreen({ onSignedIn, notice, isOffline }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [fieldError, setFieldError] = useState('');
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const insets = getSafeAreaInsets();

  async function handleSignIn() {
    setFieldError('');
    setAuthError('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setFieldError('Enter a valid employee email address.');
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
      <StatusBar style="light" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        {/* Top Crimson Rounded Header matching Reference 1 */}
        <View style={[styles.heroHeader, { paddingTop: insets.top + 16 }]}>
          <View style={styles.welcomePill}>
            <View style={styles.welcomeDot} />
            <Text style={styles.welcomePillText}>WELCOME BACK</Text>
          </View>
          <Text style={styles.heroTitle}>EMPLOYEE LOGIN</Text>
        </View>

        {/* Main White Body */}
        <View style={[styles.body, { paddingBottom: insets.bottom + 20 }]}>
          <View style={styles.brandBlock}>
            <BrandWordmark size={14.5} />
            <Text style={styles.tagline}>SMART SOLUTIONS</Text>

            <Image
              source={getProductImage('cover')}
              style={styles.heroImage}
              resizeMode="contain"
              accessibilityLabel="Sharp BP-15C multifunction printer"
            />

            <View style={styles.featurePills}>
              {['AR Viewer', 'Product Catalog', 'Configurator'].map((label) => (
                <View key={label} style={styles.featurePill}>
                  <Text style={styles.featureStar}>★</Text>
                  <Text style={styles.featurePillText}>{label}</Text>
                </View>
              ))}
            </View>
          </View>

          {isOffline && (
            <Banner
              tone="warning"
              title="Offline"
              message="Connect to the network to sign in."
            />
          )}

          {!!notice && !authError && (
            <Banner tone="info" title="Session update" message={notice} />
          )}

          {!!authError && (
            <Banner tone="error" title="Sign-in failed" message={authError} />
          )}

          {/* Direct Form Inputs (no outer card, matching Reference 1) */}
          <View style={styles.formBlock}>
            <Text style={styles.label}>EMPLOYEE ID</Text>
            <View style={styles.inputBox}>
              <IdBadgeIcon color="#D91632" size={18} />
              <TextInput
                value={email}
                onChangeText={(text) => { setEmail(text); if (fieldError) setFieldError(''); }}
                placeholder="Enter your employee ID"
                placeholderTextColor="#9CA3AF"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="emailAddress"
                autoComplete="email"
                editable={!submitting}
                returnKeyType="next"
                accessibilityLabel="Employee ID or email"
                style={styles.input}
              />
            </View>

            <View style={styles.passwordHeader}>
              <Text style={styles.label}>PASSWORD</Text>
              <Pressable
                onPress={() => Alert.alert('Forgot Password', 'Please contact IT Support to reset your employee password.')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Forgot password"
              >
                <Text style={styles.forgotText}>Forgot password?</Text>
              </Pressable>
            </View>
            <View style={styles.inputBox}>
              <LockIcon color="#D91632" size={18} />
              <TextInput
                value={password}
                onChangeText={(text) => { setPassword(text); if (fieldError) setFieldError(''); }}
                placeholder="Enter your password"
                placeholderTextColor="#9CA3AF"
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
              <Pressable
                onPress={() => setShowPassword((prev) => !prev)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              >
                <EyeIcon color="#9CA3AF" size={18} hidden={showPassword} />
              </Pressable>
            </View>

            {!!fieldError && (
              <Text style={styles.fieldError} accessibilityRole="alert">{fieldError}</Text>
            )}

            <Pressable
              onPress={() => setRememberMe((prev) => !prev)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: rememberMe }}
              style={styles.rememberRow}
            >
              <View style={[styles.checkbox, rememberMe && styles.checkboxChecked]}>
                {rememberMe && <Text style={styles.checkboxMark}>✓</Text>}
              </View>
              <Text style={styles.rememberText}>Remember me</Text>
            </Pressable>

            <Pressable
              onPress={handleSignIn}
              disabled={submitting}
              accessibilityRole="button"
              accessibilityLabel="Login"
              accessibilityState={{ disabled: submitting, busy: submitting }}
              style={({ pressed }) => [
                styles.loginBtn,
                submitting && styles.disabledBtn,
                pressed && !submitting && styles.pressed,
              ]}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.loginBtnText}>LOGIN  →</Text>
              )}
            </Pressable>
          </View>

          {/* Footer matching Reference 1 */}
          <View style={styles.footer}>
            <View style={styles.supportRow}>
              <Text style={styles.supportMuted}>Need access? </Text>
              <Pressable
                onPress={() => Alert.alert('IT Support', 'Please contact your Asia Business Solutions IT administrator for account access.')}
                hitSlop={6}
              >
                <Text style={styles.supportLink}>Contact IT Support</Text>
              </Pressable>
            </View>
            <Text style={styles.copyright}>
              © 2026 asiabusinesssolutions. All Rights Reserved.
            </Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#FFFFFF' },
  scrollContent: { flexGrow: 1, backgroundColor: '#FFFFFF' },
  heroHeader: {
    backgroundColor: '#D61430',
    borderBottomLeftRadius: 30,
    borderBottomRightRadius: 30,
    paddingBottom: 24,
    paddingHorizontal: 20,
    alignItems: 'center',
    shadowColor: '#8A0B1E',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 6,
  },
  welcomePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.34)',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    marginBottom: 12,
  },
  welcomeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FCA5A5',
  },
  welcomePillText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  body: {
    flex: 1,
    paddingHorizontal: 22,
    paddingTop: 18,
    paddingBottom: 22,
    justifyContent: 'space-between',
  },
  brandBlock: {
    alignItems: 'center',
  },
  tagline: {
    fontSize: 20,
    fontWeight: '900',
    color: '#D91632',
    letterSpacing: 0.4,
    marginTop: 8,
  },
  heroImage: {
    width: 220,
    height: 158,
    marginTop: 8,
    marginBottom: 8,
  },
  featurePills: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  featurePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F7F7F8',
    borderWidth: 1,
    borderColor: '#ECECEF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  featureStar: {
    fontSize: 10,
    color: '#E31837',
  },
  featurePillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#374151',
  },
  formBlock: {
    marginTop: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: '800',
    color: '#4B5563',
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  passwordHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 6,
  },
  forgotText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#D91632',
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 48,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E5EA',
    borderRadius: 12,
    paddingHorizontal: 14,
  },
  input: {
    flex: 1,
    fontSize: 14,
    color: COLORS.text,
    paddingVertical: 0,
  },
  fieldError: {
    marginTop: 6,
    fontSize: 12,
    color: '#D91632',
    fontWeight: '600',
  },
  rememberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    alignSelf: 'flex-start',
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#0D9488',
    borderColor: '#0D9488',
  },
  checkboxMark: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    lineHeight: 13,
  },
  rememberText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#4B5563',
  },
  loginBtn: {
    marginTop: 18,
    height: 50,
    borderRadius: 12,
    backgroundColor: '#ED1C3A',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#D91632',
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  disabledBtn: { opacity: 0.7 },
  loginBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  footer: {
    alignItems: 'center',
    paddingTop: 22,
  },
  supportRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  supportMuted: {
    fontSize: 12,
    color: '#6B7280',
  },
  supportLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D91632',
  },
  copyright: {
    fontSize: 10,
    color: '#9CA3AF',
    marginTop: 5,
  },
  pressed: { opacity: 0.8 },
});
