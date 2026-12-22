import 'dart:async';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:equatable/equatable.dart';
import '../../../data/models/auth/user_model.dart';
import '../../../data/repositories/auth/auth_repository.dart';

part 'auth_event.dart';
part 'auth_state.dart';

class AuthBloc extends Bloc<AuthEvent, AuthState> {
  final AuthRepository _repository;
  late final StreamSubscription<User?> _session;
  StreamSubscription<void>? _profile;
  String? _watchedUid;
  bool _refreshPending = false;

  Future<void> _stopWatching() async {
    _watchedUid = null;
    await _profile?.cancel();
    _profile = null;
  }

  void _watch(UserModel user) {
    if (_watchedUid == user.uid) return;
    _watchedUid = user.uid;
    _profile = _repository
        .profileChanges(user)
        .listen(
          (_) => add(_ProfileChanged()),
          onError: (Object _) {
            _watchedUid = null;
            add(AuthCheckRequested());
          },
          cancelOnError: true,
        );
  }

  DateTime? _resendAt;
  String? _verificationUid;
  DateTime? resetAvailableAt;
  static const cooldown = Duration(seconds: 60);

  AuthBloc({required AuthRepository authRepository})
    : _repository = authRepository,
      super(AuthInitial()) {
    on<AuthEvent>(
      _handle,
      transformer: (events, handler) => events.asyncExpand(handler),
    );
    _session = _repository.authStateChanges.listen((user) {
      if (user == null &&
          (state is AuthAuthenticated ||
              state is AuthEmailUnverified ||
              state is AuthRestricted)) {
        add(AuthCheckRequested());
      }
    });
  }

  // Reject repeated form submissions while the first request is in flight.
  bool _busy = false;
  @override
  void add(AuthEvent event) {
    if (_busy && event is! AuthLogoutRequested) {
      if (event is AuthCheckRequested) _refreshPending = true;
      return;
    }
    _busy = true;
    super.add(event);
  }

  Future<void> _handle(AuthEvent event, Emitter<AuthState> emit) async {
    final previous = state;
    emit(AuthLoading());
    try {
      if (event is! AuthCheckRequested) await _stopWatching();
      if (event is AuthVerificationRequested &&
          previous is AuthEmailUnverified) {
        await _verify(previous.email, emit);
        return;
      }
      UserModel? user;
      if (event is AuthLoginRequested) {
        user = await _repository.signIn(event.email, event.password);
      } else if (event is AuthSignUpRequested) {
        user = await _repository.signUp(
          event.name,
          event.email,
          event.password,
        );
      } else if (event is AuthLogoutRequested) {
        await _repository.signOut();
      } else if (event is AuthPasswordResetRequested) {
        if (resetAvailableAt?.isAfter(DateTime.now()) != true) {
          await _repository.resetPassword(event.email);
          resetAvailableAt = DateTime.now().add(cooldown);
        }
        emit(AuthPasswordResetSent());
      } else {
        user = await _repository.checkAuthState(
          refreshIdentity: event is! _ProfileChanged,
        );
      }
      if (user == null) {
        emit(AuthUnauthenticated());
        return;
      }
      final email = _repository.unverifiedEmail;
      if (email != null) {
        if (_verificationUid != user.uid) {
          _verificationUid = user.uid;
          _resendAt = null;
        }
        if (event is AuthSignUpRequested) {
          await _verify(email, emit);
        } else {
          emit(
            AuthEmailUnverified(
              email,
              _resendAt,
              'Open the link in your email, then check again.',
            ),
          );
        }
        return;
      }
      if (_watchedUid != user.uid) await _stopWatching();
      _watch(user);
      emit(AuthAuthenticated(user: user));
    } on AccountRestricted catch (e) {
      emit(AuthRestricted(e.reason));
    } on ProfileUnavailable {
      emit(AuthProfileUnavailable());
    } catch (error) {
      if (error is FirebaseAuthException &&
          event is AuthCheckRequested &&
          [
            'user-disabled',
            'user-not-found',
            'user-token-expired',
            'invalid-user-token',
          ].contains(error.code)) {
        try {
          await _repository.signOut();
        } catch (_) {
          emit(AuthProfileUnavailable());
          return;
        }
        emit(AuthUnauthenticated());
        return;
      }
      if (event is AuthLogoutRequested || event is AuthCheckRequested) {
        emit(AuthProfileUnavailable());
        return;
      }
      final code = error is FirebaseAuthException ? error.code : '';
      final message = switch (code) {
        'network-request-failed' => 'Check your connection and try again.',
        'too-many-requests' => 'Too many attempts. Try again later.',
        'weak-password' => 'Choose a stronger password.',
        'invalid-email' => 'Enter a valid email address.',
        'wrong-password' ||
        'user-not-found' ||
        'invalid-credential' => 'Check your email and password.',
        _ => 'Unable to complete your request. Please try again.',
      };
      emit(AuthError(message: message));
      emit(AuthUnauthenticated());
    } finally {
      _busy = false;
      if (_profile != null && state is! AuthAuthenticated) {
        await _stopWatching();
      }
      if (_refreshPending && !isClosed) {
        _refreshPending = false;
        add(AuthCheckRequested());
      }
    }
  }

  Future<void> _verify(String email, Emitter<AuthState> emit) async {
    var message = 'A link has already been sent.';
    if (_resendAt?.isAfter(DateTime.now()) != true) {
      try {
        await _repository.sendVerification();
        _resendAt = DateTime.now().add(cooldown);
        message = 'Check your inbox and spam folder for the verification link.';
      } catch (_) {
        message = 'Could not send a link. Please try again later.';
      }
    }
    emit(AuthEmailUnverified(email, _resendAt, message));
  }

  @override
  Future<void> close() async {
    await _session.cancel();
    await _stopWatching();
    return super.close();
  }
}
