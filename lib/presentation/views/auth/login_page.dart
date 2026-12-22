import 'account_pages.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'auth_layout.dart';
import '../../../core/routing/app_router.dart';
import '../../../core/utils/helpers.dart';
import '../../blocs/auth/auth_bloc.dart';

class LoginPage extends StatefulWidget {
  const LoginPage({super.key});

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final TextEditingController _emailController = TextEditingController();
  final TextEditingController _passwordController = TextEditingController();
  final _formKey = GlobalKey<FormState>();

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  void _login() {
    if (context.read<AuthBloc>().state is AuthLoading) return;
    if (_formKey.currentState!.validate()) {
      FocusScope.of(context).unfocus();
      context.read<AuthBloc>().add(
        AuthLoginRequested(
          email: _emailController.text.trim(),
          password: _passwordController.text,
        ),
      );
    }
  }

  void _forgotPassword() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ForgotPasswordPage(_emailController.text.trim()),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => BlocConsumer<AuthBloc, AuthState>(
    listener: (context, state) {
      if (ModalRoute.of(context)?.isCurrent == true && state is AuthError) {
        Helpers.showSnackBar(context, state.message, isError: true);
      }
    },
    builder: (context, state) {
      final busy = state is AuthLoading;
      return Form(
        key: _formKey,
        child: AuthLayout(
          title: 'Welcome back',
          subtitle: 'Sign in to follow events and manage your teams.',
          footer: AuthPrompt(
            "Don't have an account?",
            'Sign Up',
            busy
                ? null
                : () => Navigator.of(context).pushNamed(AppRouter.signUp),
          ),
          children: [
            AuthEmail(_emailController, enabled: !busy),
            const SizedBox(height: 18),
            AuthPassword(
              controller: _passwordController,
              enabled: !busy,
              validator: validatePassword,
              submit: _login,
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: busy ? null : _forgotPassword,
                child: const Text('Forgot Password?'),
              ),
            ),
            const SizedBox(height: 8),
            AuthAction(label: 'Sign In', onPressed: _login, busy: busy),
          ],
        ),
      );
    },
  );
}
