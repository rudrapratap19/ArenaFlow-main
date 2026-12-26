import '../../../core/widgets/arena_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../core/constants/app_colors.dart';
import '../../../core/widgets/arena_track.dart';
import '../../../core/utils/helpers.dart';

class AuthLayout extends StatelessWidget {
  final String title, subtitle;
  final List<Widget> children;
  final Widget footer;
  const AuthLayout({
    super.key,
    required this.title,
    required this.subtitle,
    required this.children,
    required this.footer,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final dark = theme.brightness == Brightness.dark;
    final inset = MediaQuery.paddingOf(context).top;
    final narrow = MediaQuery.sizeOf(context).width < 360;
    final gutter = narrow ? 14.0 : 22.0;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light.copyWith(
        systemNavigationBarColor: theme.scaffoldBackgroundColor,
        systemNavigationBarIconBrightness: dark
            ? Brightness.light
            : Brightness.dark,
      ),
      child: Scaffold(
        body: SafeArea(
          top: false,
          child: SingleChildScrollView(
            keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
            child: ArenaEntrance(
              child: Stack(
                children: [
                  Positioned(
                    top: 0,
                    left: 0,
                    right: 0,
                    height: inset + 190,
                    child: const DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          colors: [
                            Color(0xff231c24),
                            Color(0xff652b30),
                            Color(0xffcb4e32),
                          ],
                        ),
                      ),
                      child: CustomPaint(painter: ArenaTrack()),
                    ),
                  ),
                  Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 500),
                      child: Padding(
                        padding: EdgeInsets.fromLTRB(
                          gutter,
                          inset + 40,
                          gutter,
                          24,
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Row(
                              children: [
                                const ArenaLogo(size: 46),
                                const SizedBox(width: 12),
                                const Flexible(
                                  child: FittedBox(
                                    fit: BoxFit.scaleDown,
                                    child: Text(
                                      'ArenaFlow',
                                      style: TextStyle(
                                        fontSize: 28,
                                        fontWeight: FontWeight.w900,
                                        letterSpacing: -1,
                                        color: Colors.white,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 36),
                            DecoratedBox(
                              decoration: BoxDecoration(
                                color: colors.surface,
                                borderRadius: BorderRadius.circular(16),
                                border: Border.all(color: colors.outline),
                                boxShadow: const [
                                  BoxShadow(
                                    color: Color(0x0e471b14),
                                    offset: Offset(0, 8),
                                    blurRadius: 24,
                                  ),
                                ],
                              ),
                              child: Padding(
                                padding: EdgeInsets.symmetric(
                                  horizontal: gutter,
                                  vertical: 26,
                                ),
                                child: AutofillGroup(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      Semantics(
                                        header: true,
                                        child: Text(
                                          title,
                                          style: TextStyle(
                                            color: colors.onSurface,
                                            fontSize: 28,
                                            fontWeight: FontWeight.w800,
                                            height: 1.15,
                                            letterSpacing: -.8,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(height: 8),
                                      Text(
                                        subtitle,
                                        style: theme.textTheme.bodyMedium
                                            ?.copyWith(
                                              height: 1.45,
                                              color: colors.onSurfaceVariant,
                                            ),
                                      ),
                                      const SizedBox(height: 24),
                                      ...children,
                                    ],
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(height: 14),
                            footer,
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class AuthAction extends StatelessWidget {
  final VoidCallback? onPressed;
  final bool busy;
  final String label;
  const AuthAction({
    super.key,
    required this.label,
    required this.onPressed,
    required this.busy,
  });
  @override
  Widget build(BuildContext context) => ElevatedButton(
    style: ElevatedButton.styleFrom(
      elevation: 0,
      minimumSize: const Size(0, 54),
      backgroundColor: AppColors.primaryDark,
      foregroundColor: Colors.white,
      padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 12),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(9)),
    ),
    onPressed: busy ? null : onPressed,
    child: busy
        ? const SizedBox.square(
            dimension: 22,
            child: CircularProgressIndicator(
              strokeWidth: 2.5,
              semanticsLabel: 'Please wait',
            ),
          )
        : Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Flexible(
                child: Text(
                  label,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 16,
                  ),
                ),
              ),
              if (onPressed != null) ...[
                const SizedBox(width: 10),
                const Icon(Icons.arrow_forward_rounded, size: 20),
              ],
            ],
          ),
  );
}

class AuthEmail extends StatelessWidget {
  final TextEditingController controller;
  final bool enabled;
  const AuthEmail(this.controller, {super.key, required this.enabled});
  @override
  Widget build(BuildContext context) => TextFormField(
    controller: controller,
    enabled: enabled,
    keyboardType: TextInputType.emailAddress,
    autofillHints: const [AutofillHints.email],
    autocorrect: false,
    textInputAction: TextInputAction.next,
    decoration: const InputDecoration(
      labelText: 'Email Address',
      prefixIcon: Icon(Icons.mail_outline_rounded),
      errorMaxLines: 3,
    ),
    validator: (v) {
      if (v == null || v.trim().isEmpty) return 'Please enter your email';
      return Helpers.isValidEmail(v.trim())
          ? null
          : 'Please enter a valid email';
    },
  );
}

class AuthPassword extends StatefulWidget {
  final TextEditingController? controller;
  final bool enabled, creating, confirm;
  final VoidCallback? submit;
  final FormFieldValidator<String> validator;
  const AuthPassword({
    super.key,
    this.controller,
    required this.enabled,
    this.creating = false,
    this.confirm = false,
    this.submit,
    required this.validator,
  });
  @override
  State<AuthPassword> createState() => _AuthPasswordState();
}

class _AuthPasswordState extends State<AuthPassword> {
  bool visible = false;
  @override
  Widget build(BuildContext context) => TextFormField(
    controller: widget.controller,
    enabled: widget.enabled,
    obscureText: !visible,
    enableSuggestions: false,
    autocorrect: false,
    autofillHints: [
      widget.creating ? AutofillHints.newPassword : AutofillHints.password,
    ],
    textInputAction: widget.submit == null
        ? TextInputAction.next
        : TextInputAction.done,
    onFieldSubmitted: widget.submit == null ? null : (_) => widget.submit!(),
    validator: widget.validator,
    decoration: InputDecoration(
      labelText: widget.confirm ? 'Confirm password' : 'Password',
      helperText: widget.creating && !widget.confirm
          ? 'At least 6 characters'
          : null,
      errorMaxLines: 3,
      helperMaxLines: 2,
      prefixIcon: const Icon(Icons.lock_outline_rounded),
      suffixIcon: IconButton(
        tooltip: visible ? 'Hide password' : 'Show password',
        onPressed: widget.enabled
            ? () => setState(() => visible = !visible)
            : null,
        icon: Icon(
          visible ? Icons.visibility_off_outlined : Icons.visibility_outlined,
        ),
      ),
    ),
  );
}

String? validatePassword(String? value) {
  if (value == null || value.isEmpty) return 'Please enter your password';
  return value.length < 6 ? 'Password must be at least 6 characters' : null;
}

class AuthPrompt extends StatelessWidget {
  final String message, label;
  final VoidCallback? onPressed;
  const AuthPrompt(this.message, this.label, this.onPressed, {super.key});
  @override
  Widget build(BuildContext context) => Wrap(
    alignment: WrapAlignment.center,
    crossAxisAlignment: WrapCrossAlignment.center,
    children: [
      Text(message),
      TextButton(
        onPressed: onPressed,
        child: Text(label, style: const TextStyle(fontWeight: FontWeight.w700)),
      ),
    ],
  );
}
