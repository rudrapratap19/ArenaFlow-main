import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'auth_layout.dart';

import '../../../core/utils/helpers.dart';
import '../../blocs/auth/auth_bloc.dart';

class SignUpPage extends StatefulWidget {
  const SignUpPage({super.key});

  @override
  State<SignUpPage> createState() => _SignUpPageState();
}

class _SignUpPageState extends State<SignUpPage> {
  final TextEditingController _nameController = TextEditingController();
  final TextEditingController _emailController = TextEditingController();
  final TextEditingController _passwordController = TextEditingController();
  final _formKey = GlobalKey<FormState>();

  @override
  void dispose() {
    _nameController.dispose();
    _emailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  void _signUp() {
    if (context.read<AuthBloc>().state is AuthLoading) return;
    if (_formKey.currentState!.validate()) {
      FocusScope.of(context).unfocus();
      context.read<AuthBloc>().add(
        AuthSignUpRequested(
          name: _nameController.text.trim(),
          email: _emailController.text.trim(),
          password: _passwordController.text,
        ),
      );
    }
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
          title: 'Create your account',
          subtitle: 'Join tournaments and build your team.',
          footer: AuthPrompt(
            'Already have an account?',
            'Sign In',
            busy ? null : () => Navigator.of(context).pop(),
          ),
          children: [
            TextFormField(
              controller: _nameController,
              enabled: !busy,
              textInputAction: TextInputAction.next,
              textCapitalization: TextCapitalization.words,
              autofillHints: const [AutofillHints.name],
              decoration: const InputDecoration(
                labelText: 'Full Name',
                prefixIcon: Icon(Icons.person_outline_rounded),
                errorMaxLines: 3,
              ),
              validator: (value) =>
                  value == null ||
                      value.trim().isEmpty ||
                      value.trim().length > 80
                  ? 'Enter a name of up to 80 characters'
                  : null,
            ),
            const SizedBox(height: 18),
            AuthEmail(_emailController, enabled: !busy),
            const SizedBox(height: 18),
            AuthPassword(
              controller: _passwordController,
              enabled: !busy,
              validator: validatePassword,
              creating: true,
            ),
            const SizedBox(height: 16),
            AuthPassword(
              enabled: !busy,
              creating: true,
              confirm: true,
              validator: (value) => value == _passwordController.text
                  ? null
                  : 'Passwords do not match',
              submit: _signUp,
            ),
            const SizedBox(height: 24),
            AuthAction(label: 'Create Account', onPressed: _signUp, busy: busy),
          ],
        ),
      );
    },
  );
}
