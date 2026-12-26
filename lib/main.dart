import 'core/widgets/arena_ui.dart';
import 'core/widgets/arena_splash.dart';
import 'package:firebase_app_check/firebase_app_check.dart';
import 'presentation/views/auth/account_pages.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'core/constants/app_constants.dart';
import 'core/theme/app_theme.dart';
import 'core/routing/app_router.dart';
import 'data/services/firebase/local_storage_service.dart';
import 'data/services/firebase/firebase_service.dart';
import 'data/repositories/auth/auth_repository.dart';
import 'presentation/blocs/auth/auth_bloc.dart';
import 'presentation/blocs/theme/theme_cubit.dart';
import 'firebase_options.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();

  runApp(
    FutureBuilder<FirebaseService>(
      future: _initialize(),
      builder: (context, snapshot) {
        if (snapshot.hasData) {
          return ArenaFlowApp(firebaseService: snapshot.requireData);
        }
        if (snapshot.hasError) {
          return const MaterialApp(
            debugShowCheckedModeBanner: false,
            home: ArenaStatePage(
              'Unable to start ArenaFlow. Please restart the app.',
            ),
          );
        }
        return const MaterialApp(
          debugShowCheckedModeBanner: false,
          home: ArenaSplash(),
        );
      },
    ),
  );
}

Future<FirebaseService> _initialize() async {
  await clearLegacySession();
  const local = kDebugMode && bool.fromEnvironment('USE_EMULATORS');
  const useStaging = bool.fromEnvironment('USE_STAGING');
  final app = local
      ? await Firebase.initializeApp(
          name: 'demo-arenaflow',
          options: const FirebaseOptions(
            appId: '1:1234567890:android:1234567890abcdef',
            projectId: 'demo-arenaflow',
            messagingSenderId: '1234567890',
            apiKey: 'demo-api-key',
          ),
        )
      : useStaging
      // Let Android's google-services plugin load src/staging/google-services.json
      // (arenaflow-staging) instead of DefaultFirebaseOptions (arenaflow-2db49).
      ? await Firebase.initializeApp()
      : await Firebase.initializeApp(
          options: DefaultFirebaseOptions.currentPlatform,
        );
  if (!local &&
      !kIsWeb &&
      defaultTargetPlatform == TargetPlatform.android &&
      (useStaging || const bool.fromEnvironment('ENABLE_APP_CHECK'))) {
    await FirebaseAppCheck.instanceFor(app: app).activate(
      androidProvider: kDebugMode
          ? AndroidProvider.debug
          : AndroidProvider.playIntegrity,
    );
  }
  final service = FirebaseService(app);
  if (local) {
    await service.auth.useAuthEmulator('localhost', 9099);
    service.firestore.useFirestoreEmulator('localhost', 8080);
  }
  return service;
}

class ArenaFlowApp extends StatelessWidget {
  final FirebaseService firebaseService;
  const ArenaFlowApp({super.key, required this.firebaseService});

  @override
  Widget build(BuildContext context) {
    return MultiRepositoryProvider(
      providers: [
        RepositoryProvider<FirebaseService>.value(value: firebaseService),
        RepositoryProvider<AuthRepository>(
          create: (context) => AuthRepository(firebaseService: firebaseService),
        ),
      ],
      child: MultiBlocProvider(
        providers: [
          BlocProvider<AuthBloc>(
            create: (context) =>
                AuthBloc(authRepository: context.read<AuthRepository>())
                  ..add(AuthCheckRequested()),
          ),
          BlocProvider<ThemeCubit>(create: (_) => ThemeCubit()),
        ],
        child: _SessionLifecycle(
          child: BlocBuilder<ThemeCubit, ThemeMode>(
            builder: (context, themeMode) {
              return BlocBuilder<AuthBloc, AuthState>(
                buildWhen: (previous, current) =>
                    current is AuthAuthenticated ||
                    current is AuthUnauthenticated ||
                    current is AuthProfileUnavailable ||
                    current is AuthRestricted ||
                    current is AuthEmailUnverified,
                builder: (context, state) {
                  final user = state is AuthAuthenticated ? state.user : null;
                  return KeyedSubtree(
                    key: ValueKey<Object>(user ?? state.runtimeType),
                    child: MaterialApp(
                      title: AppConstants.appName,
                      debugShowCheckedModeBanner: false,
                      theme: AppTheme.lightTheme,
                      darkTheme: AppTheme.darkTheme,
                      themeMode: themeMode,
                      home: state is AuthRestricted
                          ? AccountRestrictedPage(state.reason)
                          : state is AuthEmailUnverified
                          ? EmailVerificationPage(state)
                          : state is AuthProfileUnavailable
                          ? const _ProfileRecovery()
                          : state is AuthInitial || state is AuthLoading
                          ? const ArenaSplash()
                          : null,
                      onGenerateRoute: (settings) => AppRouter.generateRoute(
                        settings,
                        signedIn: user != null,
                        organizer: user?.isOrganizer ?? false,
                      ),
                    ),
                  );
                },
              );
            },
          ),
        ),
      ),
    );
  }
}

class _ProfileRecovery extends StatelessWidget {
  const _ProfileRecovery();
  @override
  Widget build(BuildContext context) => ArenaStatePage(
    'Unable to open your profile.',
    actions: [
      FilledButton(
        onPressed: () => context.read<AuthBloc>().add(AuthCheckRequested()),
        child: const Text('Retry'),
      ),
      TextButton(
        onPressed: () => context.read<AuthBloc>().add(AuthLogoutRequested()),
        child: const Text('Sign out'),
      ),
    ],
  );
}

class _SessionLifecycle extends StatefulWidget {
  final Widget child;
  const _SessionLifecycle({required this.child});
  @override
  State<_SessionLifecycle> createState() => _SessionLifecycleState();
}

class _SessionLifecycleState extends State<_SessionLifecycle> {
  late final AppLifecycleListener listener;
  @override
  void initState() {
    super.initState();
    listener = AppLifecycleListener(
      onResume: () {
        final bloc = context.read<AuthBloc>();
        if (bloc.state is AuthAuthenticated ||
            bloc.state is AuthEmailUnverified ||
            bloc.state is AuthRestricted) {
          bloc.add(AuthCheckRequested());
        }
      },
    );
  }

  @override
  void dispose() {
    listener.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
