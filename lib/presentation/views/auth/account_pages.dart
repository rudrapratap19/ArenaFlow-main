import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../../../core/utils/helpers.dart';
import '../../../data/repositories/auth/auth_repository.dart';
import '../../blocs/auth/auth_bloc.dart';

class EmailVerificationPage extends StatelessWidget {
  final AuthEmailUnverified account;
  const EmailVerificationPage(this.account, {super.key});
  @override
  Widget build(BuildContext context) {
    final bloc = context.read<AuthBloc>();
    final busy = context.select((AuthBloc b) => b.state is AuthLoading);
    return _AccountPage(
      icon: Icons.mark_email_unread_outlined,
      title: 'Verify your email',
      children: [
        Text(account.email, textAlign: TextAlign.center),
        Text(account.message, textAlign: TextAlign.center),
        FilledButton(
          onPressed: busy ? null : () => bloc.add(AuthCheckRequested()),
          child: const Text('Check verification'),
        ),
        _SendButton(
          deadline: account.resendAt,
          label: 'Send verification link',
          onSend: busy ? null : () => bloc.add(AuthVerificationRequested()),
        ),
        TextButton(
          onPressed: () => bloc.add(AuthLogoutRequested()),
          child: const Text('Sign out'),
        ),
      ],
    );
  }
}

class AccountRestrictedPage extends StatelessWidget {
  final Restriction reason;
  const AccountRestrictedPage(this.reason, {super.key});
  @override
  Widget build(BuildContext context) => _AccountPage(
    icon: Icons.lock_outline,
    title: switch (reason) {
      Restriction.suspended => 'Account suspended',
      Restriction.deletionPending => 'Account deletion pending',
      Restriction.disabled => 'Account disabled',
    },
    children: [
      const Text(
        'Access is restricted. Contact the ArenaFlow operator if you need help.',
        textAlign: TextAlign.center,
      ),
      FilledButton(
        onPressed: () => context.read<AuthBloc>().add(AuthCheckRequested()),
        child: const Text('Check access'),
      ),
      TextButton(
        onPressed: () => context.read<AuthBloc>().add(AuthLogoutRequested()),
        child: const Text('Sign out'),
      ),
    ],
  );
}

class ForgotPasswordPage extends StatefulWidget {
  final String email;
  const ForgotPasswordPage(this.email, {super.key});
  @override
  State<ForgotPasswordPage> createState() => _ForgotPasswordPageState();
}

class _ForgotPasswordPageState extends State<ForgotPasswordPage> {
  final _field = GlobalKey<FormFieldState<String>>();
  bool sent = false;
  String? error;
  @override
  Widget build(BuildContext context) {
    final bloc = context.read<AuthBloc>();
    return BlocConsumer<AuthBloc, AuthState>(
      listener: (context, state) {
        if (state is AuthPasswordResetSent) {
          setState(() {
            sent = true;
            error = null;
          });
        }
        if (state is AuthError) setState(() => error = state.message);
      },
      builder: (context, state) => _AccountPage(
        icon: Icons.lock_reset,
        title: 'Reset password',
        children: [
          Text(
            sent
                ? 'If an account exists, check your inbox for reset instructions.'
                : 'Enter your account email to request a reset link.',
            textAlign: TextAlign.center,
          ),
          TextFormField(
            key: _field,
            initialValue: widget.email,
            keyboardType: TextInputType.emailAddress,
            enabled: state is! AuthLoading,
            decoration: const InputDecoration(labelText: 'Email address'),
            onChanged: (_) {
              if (sent || error != null) {
                setState(() {
                  sent = false;
                  error = null;
                });
              }
            },
            validator: (v) => Helpers.isValidEmail(v ?? '')
                ? null
                : 'Enter a valid email address',
          ),
          if (error != null) Text(error!, textAlign: TextAlign.center),
          _SendButton(
            deadline: bloc.resetAvailableAt,
            label: sent ? 'Send again' : 'Send reset link',
            onSend: state is AuthLoading
                ? null
                : () {
                    if (_field.currentState!.validate()) {
                      bloc.add(
                        AuthPasswordResetRequested(
                          email: _field.currentState!.value!.trim(),
                        ),
                      );
                    }
                  },
          ),
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Back to sign in'),
          ),
        ],
      ),
    );
  }
}

class _SendButton extends StatefulWidget {
  final DateTime? deadline;
  final String label;
  final VoidCallback? onSend;
  const _SendButton({
    required this.deadline,
    required this.label,
    required this.onSend,
  });
  @override
  State<_SendButton> createState() => _SendButtonState();
}

class _SendButtonState extends State<_SendButton> {
  Timer? timer;
  int get seconds =>
      ((widget.deadline?.difference(DateTime.now()).inMilliseconds ?? 0) / 1000)
          .ceil();
  void start() {
    timer?.cancel();
    if (seconds > 0) {
      timer = Timer.periodic(const Duration(seconds: 1), (t) {
        if (seconds <= 0) t.cancel();
        setState(() {});
      });
    }
  }

  @override
  void initState() {
    super.initState();
    start();
  }

  @override
  void didUpdateWidget(_SendButton old) {
    super.didUpdateWidget(old);
    if (widget.deadline != old.deadline) start();
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => OutlinedButton(
    onPressed: seconds > 0 ? null : widget.onSend,
    child: Text(seconds > 0 ? 'Resend in ${seconds}s' : widget.label),
  );
}

class _AccountPage extends StatelessWidget {
  final IconData icon;
  final String title;
  final List<Widget> children;
  const _AccountPage({
    required this.icon,
    required this.title,
    required this.children,
  });
  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(28),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  icon,
                  size: 60,
                  color: Theme.of(context).colorScheme.primary,
                ),
                const SizedBox(height: 24),
                Text(
                  title,
                  style: Theme.of(context).textTheme.headlineSmall,
                  textAlign: TextAlign.center,
                ),
                for (final child in children) ...[
                  const SizedBox(height: 16),
                  child,
                ],
              ],
            ),
          ),
        ),
      ),
    ),
  );
}
